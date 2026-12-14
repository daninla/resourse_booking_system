import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request, { Response } from 'supertest';
import { AppModule } from '../src/app.module';
import { hashToken } from '../src/auth/refresh-tokens.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { configureApp } from '../src/setup-app';
import { resetDb } from './utils/db';

/** Raw `Set-Cookie` line for the refresh cookie, if the response set or cleared it. */
const refreshSetCookie = (res: Response): string | undefined =>
  ([] as string[])
    .concat(res.headers['set-cookie'] ?? [])
    .find((c) => c.startsWith('refresh_token='));

const refreshTokenOf = (res: Response): string => {
  const line = refreshSetCookie(res);
  const value = line?.split(';')[0].slice('refresh_token='.length);
  if (!value) throw new Error(`no refresh cookie in response (status ${res.status})`);
  return value;
};

describe('Auth: refresh-token rotation, reuse detection, logout (e2e, real PostgreSQL)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const http = () => request(app.getHttpServer());
  const creds = { email: 'bob@example.com', password: 'correct horse battery' };

  const login = () => http().post('/api/auth/login').send(creds).expect(200);
  const refresh = (token?: string) => {
    const req = http().post('/api/auth/refresh');
    return token ? req.set('Cookie', `refresh_token=${token}`) : req;
  };
  const rowOf = (token: string) =>
    prisma.refreshToken.findUniqueOrThrow({ where: { tokenHash: hashToken(token) } });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    await app?.close();
  });

  beforeEach(async () => {
    await resetDb(prisma);
    await http().post('/api/auth/register').send(creds).expect(201);
  });

  describe('the cookie', () => {
    it('is httpOnly, Secure, SameSite=Strict, scoped to /api/auth, 7 days', async () => {
      const line = refreshSetCookie(await login())!;
      expect(line).toMatch(/; HttpOnly/);
      expect(line).toMatch(/; Secure/);
      expect(line).toMatch(/; SameSite=Strict/);
      expect(line).toMatch(/; Path=\/api\/auth/);
      // 7 days, minus the milliseconds between issuing the token and writing the response.
      const maxAge = Number(/Max-Age=(\d+)/.exec(line)?.[1]);
      expect(maxAge).toBeGreaterThan(7 * 24 * 3600 - 10);
      expect(maxAge).toBeLessThanOrEqual(7 * 24 * 3600);
    });

    it('only its sha256 is stored in the database', async () => {
      const token = refreshTokenOf(await login());
      const rows = await prisma.refreshToken.findMany();
      expect(rows.some((r) => r.tokenHash === token)).toBe(false);
      expect(rows.some((r) => r.tokenHash === hashToken(token))).toBe(true);
    });
  });

  describe('POST /api/auth/refresh', () => {
    it('rotates: new access token + new cookie, old token revoked and linked to its successor', async () => {
      const first = refreshTokenOf(await login());

      const res = await refresh(first).expect(200);
      const second = refreshTokenOf(res);
      expect(res.body).toMatchObject({ accessToken: expect.any(String), user: { email: creds.email } });
      expect(second).not.toBe(first);

      const [oldRow, newRow] = [await rowOf(first), await rowOf(second)];
      expect(oldRow.revokedAt).not.toBeNull();
      expect(oldRow.replacedById).toBe(newRow.id);
      expect(newRow.revokedAt).toBeNull();
      expect(newRow.familyId).toBe(oldRow.familyId);

      // The new access token works.
      await http().get('/api/auth/me').set('Authorization', `Bearer ${res.body.accessToken}`).expect(200);
    });

    it('can be chained: each new token refreshes once', async () => {
      let token = refreshTokenOf(await login());
      for (let i = 0; i < 3; i++) token = refreshTokenOf(await refresh(token).expect(200));
    });

    it('REUSE of a rotated token revokes the whole family (theft signal)', async () => {
      const stolen = refreshTokenOf(await login()); // attacker copies it
      const legit = refreshTokenOf(await refresh(stolen).expect(200)); // owner rotates

      const reuse = await refresh(stolen).expect(401); // attacker replays the old one
      expect(reuse.body).toEqual({ code: 'REFRESH_TOKEN_REUSED', message: expect.any(String) });
      expect(refreshSetCookie(reuse)).toMatch(/Expires=Thu, 01 Jan 1970/); // cookie cleared

      // The owner's current token died with the family: everyone must log in again.
      const after = await refresh(legit).expect(401);
      expect(after.body.code).toBe('REFRESH_TOKEN_REUSED');

      const family = await prisma.refreshToken.findMany({
        where: { familyId: (await rowOf(stolen)).familyId },
      });
      expect(family.length).toBeGreaterThanOrEqual(2);
      expect(family.every((t) => t.revokedAt !== null)).toBe(true);
    });

    it('reuse in one session does not touch the user’s other sessions', async () => {
      const laptop = refreshTokenOf(await login());
      const phone = refreshTokenOf(await login());
      await refresh(laptop).expect(200);
      await refresh(laptop).expect(401); // reuse → laptop family revoked

      await refresh(phone).expect(200);
    });

    it('strict: concurrent refreshes with one token → one wins, then the family is revoked', async () => {
      const token = refreshTokenOf(await login());
      const responses = await Promise.all(Array.from({ length: 5 }, () => refresh(token)));

      const ok = responses.filter((r) => r.status === 200);
      expect(ok).toHaveLength(1);
      expect(responses.filter((r) => r.status === 401)).toHaveLength(4);
      expect(responses.filter((r) => r.body.code === 'REFRESH_TOKEN_REUSED')).toHaveLength(4);
      // Even the winner's fresh token is gone: reuse was detected in its family.
      await refresh(refreshTokenOf(ok[0])).expect(401);
    });

    it('deterministic race: a refresh that started while another one held the row sees its result', async () => {
      // The test above is realistic but the race window is tiny. Here the interleaving is forced:
      // an in-flight rotation is simulated by a transaction holding the row lock.
      const token = refreshTokenOf(await login());
      const tokenHash = hashToken(token);
      let release!: () => void;
      const gate = new Promise<void>((resolve) => (release = resolve));
      let markLocked!: () => void;
      const locked = new Promise<void>((resolve) => (markLocked = resolve));

      const inFlightRotation = prisma.$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT id FROM refresh_tokens WHERE token_hash = ${tokenHash} FOR UPDATE`;
          markLocked();
          await gate;
          await tx.refreshToken.update({ where: { tokenHash }, data: { revokedAt: new Date() } });
        },
        { timeout: 15_000 },
      );

      // Only now start the HTTP refresh: the row is guaranteed to be locked by us already
      // (starting it earlier let it occasionally grab the row first and made the test flaky).
      await locked;
      const concurrent = refresh(token).then((res) => res);

      // Wait until the HTTP refresh is actually blocked on our row lock.
      const deadline = Date.now() + 10_000;
      for (;;) {
        const [{ waiting }] = await prisma.$queryRaw<{ waiting: number }[]>`
          SELECT count(*)::int AS waiting FROM pg_stat_activity
          WHERE wait_event_type = 'Lock' AND query ILIKE '%refresh_tokens%'`;
        if (waiting > 0) break;
        if (Date.now() > deadline) throw new Error('refresh never waited for the row lock');
        await new Promise((r) => setTimeout(r, 20));
      }

      release();
      await inFlightRotation;
      const res = await concurrent;
      // Without SELECT … FOR UPDATE the refresh would have read the stale row and returned 200.
      expect(res.status).toBe(401);
      expect(res.body.code).toBe('REFRESH_TOKEN_REUSED');
    });

    it.each([
      ['no cookie', undefined, 'Missing refresh token'],
      ['an unknown token', 'not-a-real-token', 'Invalid refresh token'],
    ])('401 INVALID_REFRESH_TOKEN for %s', async (_label, token, message) => {
      const res = await refresh(token).expect(401);
      expect(res.body).toEqual({ code: 'INVALID_REFRESH_TOKEN', message });
    });

    it('401 for an expired token', async () => {
      const token = refreshTokenOf(await login());
      await prisma.refreshToken.update({
        where: { tokenHash: hashToken(token) },
        data: { expiresAt: new Date(Date.now() - 1000) },
      });
      const res = await refresh(token).expect(401);
      expect(res.body).toEqual({ code: 'INVALID_REFRESH_TOKEN', message: 'Refresh token expired' });
    });
  });

  describe('logout', () => {
    it('POST /logout ends the current session only, clears the cookie, needs no access token', async () => {
      const current = refreshTokenOf(await login());
      const other = refreshTokenOf(await login());

      const res = await http()
        .post('/api/auth/logout')
        .set('Cookie', `refresh_token=${current}`)
        .expect(204);
      expect(refreshSetCookie(res)).toMatch(/Expires=Thu, 01 Jan 1970/);

      await refresh(current).expect(401);
      await refresh(other).expect(200);
    });

    it('POST /logout is idempotent (no cookie / unknown cookie → 204)', async () => {
      await http().post('/api/auth/logout').expect(204);
      await http().post('/api/auth/logout').set('Cookie', 'refresh_token=nope').expect(204);
    });

    it('POST /logout-all requires an access token and ends every session', async () => {
      await http().post('/api/auth/logout-all').expect(401);

      const a = await login();
      const b = refreshTokenOf(await login());
      await http()
        .post('/api/auth/logout-all')
        .set('Authorization', `Bearer ${a.body.accessToken}`)
        .expect(204);

      await refresh(refreshTokenOf(a)).expect(401);
      await refresh(b).expect(401);
      expect(await prisma.refreshToken.count({ where: { revokedAt: null } })).toBe(0);
    });
  });
});
