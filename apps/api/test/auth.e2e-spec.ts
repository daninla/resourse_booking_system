import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';
import { configureApp } from '../src/setup-app';
import { resetDb } from './utils/db';

describe('Auth: register / login / me (e2e, real PostgreSQL)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let jwt: JwtService;
  const http = () => request(app.getHttpServer());
  const creds = { email: 'alice@example.com', password: 'correct horse battery' };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);
    jwt = app.get(JwtService);
  });

  afterAll(async () => {
    await app?.close();
  });

  beforeEach(async () => {
    await resetDb(prisma);
  });

  describe('POST /api/auth/register', () => {
    it('creates a USER and returns an access token + public profile', async () => {
      const res = await http()
        .post('/api/auth/register')
        .send({ ...creds, timezone: 'America/New_York' })
        .expect(201);

      expect(res.body).toEqual({
        accessToken: expect.any(String),
        tokenType: 'Bearer',
        expiresIn: 900,
        user: {
          id: expect.any(String),
          email: creds.email,
          role: 'USER',
          timezone: 'America/New_York',
          createdAt: expect.any(String),
        },
      });
      expect(JSON.stringify(res.body)).not.toMatch(/password/i);
    });

    it('stores an argon2id hash, never the password', async () => {
      await http().post('/api/auth/register').send(creds).expect(201);
      const row = await prisma.user.findUniqueOrThrow({ where: { email: creds.email } });
      expect(row.passwordHash).toMatch(/^\$argon2id\$/);
      expect(row.passwordHash).not.toContain(creds.password);
      expect(row.timezone).toBe('Europe/Kyiv'); // default
    });

    it('issues a 15-minute HS256 token carrying only id and role', async () => {
      const res = await http().post('/api/auth/register').send(creds).expect(201);
      const [header, payload] = (res.body.accessToken as string)
        .split('.')
        .slice(0, 2)
        .map((part) => JSON.parse(Buffer.from(part, 'base64url').toString()));
      expect(header.alg).toBe('HS256');
      expect(Object.keys(payload).sort()).toEqual(['exp', 'iat', 'role', 'sub']);
      expect(payload.exp - payload.iat).toBe(900);
    });

    it('rejects a duplicate e-mail regardless of case → 409 EMAIL_TAKEN', async () => {
      await http().post('/api/auth/register').send(creds).expect(201);
      const res = await http()
        .post('/api/auth/register')
        .send({ ...creds, email: '  ALICE@Example.com ' })
        .expect(409);
      expect(res.body).toEqual({ code: 'EMAIL_TAKEN', message: expect.any(String) });
    });

    it('two simultaneous registrations with one e-mail: exactly one succeeds', async () => {
      const statuses = await Promise.all(
        Array.from({ length: 5 }, () => http().post('/api/auth/register').send(creds)),
      ).then((responses) => responses.map((r) => r.status).sort());
      expect(statuses).toEqual([201, 409, 409, 409, 409]);
    });

    it.each([
      ['invalid e-mail', { email: 'nope' }, 'email'],
      ['short password', { password: 'short' }, 'password'],
      ['unknown time zone', { timezone: 'Mars/Phobos' }, 'timezone'],
      ['attempt to choose a role', { role: 'ADMIN' }, 'role'],
    ])('400 VALIDATION_ERROR for %s', async (_label, override, field) => {
      const res = await http()
        .post('/api/auth/register')
        .send({ ...creds, ...override })
        .expect(400);
      expect(res.body.code).toBe('VALIDATION_ERROR');
      expect(res.body.details.map((d: { field: string }) => d.field)).toContain(field);
    });
  });

  describe('POST /api/auth/login', () => {
    beforeEach(async () => {
      await http().post('/api/auth/register').send(creds).expect(201);
    });

    it('returns a token for correct credentials (e-mail case-insensitive)', async () => {
      const res = await http()
        .post('/api/auth/login')
        .send({ ...creds, email: 'Alice@Example.COM' })
        .expect(200);
      expect(res.body.accessToken).toEqual(expect.any(String));
      expect(res.body.user.email).toBe(creds.email);
    });

    it('wrong password and unknown e-mail give the same 401', async () => {
      const wrongPassword = await http()
        .post('/api/auth/login')
        .send({ ...creds, password: 'wrong password!' })
        .expect(401);
      const unknownEmail = await http()
        .post('/api/auth/login')
        .send({ ...creds, email: 'nobody@example.com' })
        .expect(401);
      expect(wrongPassword.body).toEqual({
        code: 'INVALID_CREDENTIALS',
        message: 'Invalid email or password',
      });
      expect(unknownEmail.body).toEqual(wrongPassword.body);
    });
  });

  describe('GET /api/auth/me and the global guard', () => {
    let token: string;
    let userId: string;

    beforeEach(async () => {
      const res = await http().post('/api/auth/register').send(creds).expect(201);
      token = res.body.accessToken;
      userId = res.body.user.id;
    });

    it('returns the current user for a valid token', async () => {
      const res = await http().get('/api/auth/me').set('Authorization', `Bearer ${token}`).expect(200);
      expect(res.body).toMatchObject({ id: userId, email: creds.email, role: 'USER' });
    });

    it('401 without a token', async () => {
      const res = await http().get('/api/auth/me').expect(401);
      expect(res.body).toEqual({ code: 'UNAUTHORIZED', message: 'Missing access token' });
    });

    it('401 for an expired token', async () => {
      const expired = await jwt.signAsync({ sub: userId, role: 'USER' }, { expiresIn: -10 });
      const res = await http()
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${expired}`)
        .expect(401);
      expect(res.body.message).toBe('Access token expired');
    });

    it('401 for a token signed with another secret', async () => {
      const forged = await jwt.signAsync(
        { sub: userId, role: 'ADMIN' },
        { secret: 'some-other-secret-that-is-long-enough!!' },
      );
      const res = await http().get('/api/auth/me').set('Authorization', `Bearer ${forged}`).expect(401);
      expect(res.body.message).toBe('Invalid access token');
    });

    it('401 for an unsigned token (alg: none)', async () => {
      const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
      const unsigned = `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ sub: userId, role: 'ADMIN' })}.`;
      await http().get('/api/auth/me').set('Authorization', `Bearer ${unsigned}`).expect(401);
    });

    it('public routes stay open', async () => {
      await http().get('/api/health').expect(200);
    });
  });
});
