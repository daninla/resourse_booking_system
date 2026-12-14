import { TZDate } from '@date-fns/tz';
import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { format } from 'date-fns';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { zonedTimeToInstant } from '../src/common/time/zoned-time';
import { IdempotencyService } from '../src/idempotency/idempotency.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { configureApp } from '../src/setup-app';
import { resetDb, time } from './utils/db';

const KYIV = 'Europe/Kyiv';
const day = format(new TZDate(Date.now() + 10 * 24 * 3600_000, KYIV), 'yyyy-MM-dd');
const at = (hhmm: string) => zonedTimeToInstant(day, hhmm, KYIV).toISOString();

describe('POST /bookings with Idempotency-Key (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let jwt: JwtService;
  let roomId: string;
  let alice: { id: string; token: string };
  let bob: { id: string; token: string };
  const http = () => request(app.getHttpServer());

  async function makeUser(email: string) {
    const user = await prisma.user.create({ data: { email, passwordHash: 'not-used' } });
    return { id: user.id, token: await jwt.signAsync({ sub: user.id, role: user.role }) };
  }

  const post = (token: string, body: object, key?: string) => {
    const req = http().post('/api/bookings').set('Authorization', `Bearer ${token}`);
    return (key === undefined ? req : req.set('Idempotency-Key', key)).send(body);
  };

  const body = (overrides: object = {}) => ({
    resourceId: roomId,
    startAt: at('10:00'),
    endAt: at('11:00'),
    title: 'Planning',
    ...overrides,
  });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);
    jwt = app.get(JwtService);
  });

  beforeEach(async () => {
    await resetDb(prisma);
    alice = await makeUser('alice@example.com');
    bob = await makeUser('bob@example.com');
    roomId = (
      await prisma.resource.create({
        data: { name: 'Room', type: 'ROOM', capacity: 6, workStart: time('09:00'), workEnd: time('18:00') },
      })
    ).id;
  });

  afterAll(async () => {
    await app?.close();
  });

  it('a retry with the same key and body replays the stored 201 and books only once', async () => {
    const key = randomUUID();
    const first = await post(alice.token, body(), key).expect(201);
    expect(first.headers['idempotent-replayed']).toBeUndefined();

    const retry = await post(alice.token, body(), key).expect(201);
    expect(retry.headers['idempotent-replayed']).toBe('true');
    expect(retry.body).toEqual(first.body);

    expect(await prisma.booking.count()).toBe(1);
    expect(await prisma.auditLog.count({ where: { action: 'booking.created' } })).toBe(1);
  });

  it('without a key the same request is simply executed again (→ 409 overlap)', async () => {
    await post(alice.token, body()).expect(201);
    expect((await post(alice.token, body()).expect(409)).body.code).toBe('BOOKING_OVERLAP');
  });

  it('field order and the title whitespace that validation trims do not change the fingerprint', async () => {
    const key = randomUUID();
    const first = await post(alice.token, body(), key).expect(201);
    const { title, endAt, startAt, resourceId } = body({ title: '  Planning ' });
    const retry = await post(alice.token, { title, endAt, startAt, resourceId }, key).expect(201);
    expect(retry.body.id).toBe(first.body.id);
  });

  it('same key, different body → 422 IDEMPOTENCY_KEY_REUSED, nothing booked', async () => {
    const key = randomUUID();
    await post(alice.token, body(), key).expect(201);
    const res = await post(alice.token, body({ startAt: at('12:00'), endAt: at('13:00') }), key).expect(422);
    expect(res.body.code).toBe('IDEMPOTENCY_KEY_REUSED');
    expect(await prisma.booking.count()).toBe(1);
  });

  it('keys are per user: the same key from another user is a different request', async () => {
    const key = 'shared-key';
    await post(alice.token, body(), key).expect(201);
    await post(bob.token, body({ startAt: at('12:00'), endAt: at('13:00') }), key).expect(201);
    expect(await prisma.booking.count()).toBe(2);
  });

  it('a business-rule rejection is stored and replayed too', async () => {
    const key = randomUUID();
    const outside = body({ startAt: at('07:00'), endAt: at('08:00') });
    const first = await post(alice.token, outside, key).expect(422);
    expect(first.body.code).toBe('OUTSIDE_WORKING_HOURS');

    const retry = await post(alice.token, outside, key).expect(422);
    expect(retry.headers['idempotent-replayed']).toBe('true');
    expect(retry.body).toEqual(first.body);
  });

  it('10 parallel requests with one key → exactly one booking; the rest replay or wait', async () => {
    const key = randomUUID();
    const results = await Promise.all(Array.from({ length: 10 }, () => post(alice.token, body(), key)));

    expect(await prisma.booking.count()).toBe(1);
    const fresh = results.filter((r) => r.status === 201 && !r.headers['idempotent-replayed']);
    expect(fresh).toHaveLength(1);
    for (const r of results) {
      if (r.status === 201) expect(r.body.id).toBe(fresh[0].body.id);
      else {
        expect(r.status).toBe(409);
        expect(r.body.code).toBe('IDEMPOTENCY_IN_PROGRESS');
      }
    }
  });

  it('a claim still in progress → 409 IDEMPOTENCY_IN_PROGRESS', async () => {
    const key = randomUUID();
    await prisma.idempotencyKey.create({
      data: {
        userId: alice.id,
        key,
        requestHash: IdempotencyService.fingerprint('POST', '/bookings', body()),
        expiresAt: new Date(Date.now() + 3600_000),
      },
    });
    expect((await post(alice.token, body(), key).expect(409)).body.code).toBe('IDEMPOTENCY_IN_PROGRESS');
    expect(await prisma.booking.count()).toBe(0);
  });

  it('an abandoned claim (owner crashed > 60 s ago) is taken over', async () => {
    const key = randomUUID();
    await prisma.idempotencyKey.create({
      data: {
        userId: alice.id,
        key,
        requestHash: IdempotencyService.fingerprint('POST', '/bookings', body()),
        createdAt: new Date(Date.now() - 2 * 60_000),
        expiresAt: new Date(Date.now() + 3600_000),
      },
    });
    await post(alice.token, body(), key).expect(201);
    expect(await prisma.booking.count()).toBe(1);
  });

  it('an expired key can be used again, even for another request', async () => {
    const key = randomUUID();
    await post(alice.token, body(), key).expect(201);
    await prisma.idempotencyKey.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });
    await post(alice.token, body({ startAt: at('12:00'), endAt: at('13:00') }), key).expect(201);
    expect(await prisma.booking.count()).toBe(2);
  });

  it('a server error rolls back booking and stored response, and frees the key for a retry', async () => {
    const key = randomUUID();
    await prisma.$executeRawUnsafe(`
      CREATE FUNCTION test_fail_audit() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'simulated failure'; END $$`);
    await prisma.$executeRawUnsafe(
      'CREATE TRIGGER test_fail_audit BEFORE INSERT ON audit_logs FOR EACH ROW EXECUTE FUNCTION test_fail_audit()',
    );
    try {
      await post(alice.token, body(), key).expect(500);
    } finally {
      await prisma.$executeRawUnsafe('DROP TRIGGER test_fail_audit ON audit_logs');
      await prisma.$executeRawUnsafe('DROP FUNCTION test_fail_audit()');
    }
    expect(await prisma.booking.count()).toBe(0);
    expect(await prisma.idempotencyKey.count()).toBe(0);

    const retry = await post(alice.token, body(), key).expect(201);
    expect(retry.headers['idempotent-replayed']).toBeUndefined();
  });

  it.each([
    ['empty', ''],
    ['with spaces', 'my key'],
    ['too long', 'k'.repeat(256)],
  ])('malformed key (%s) → 400 VALIDATION_ERROR', async (_label, key) => {
    const res = await post(alice.token, body(), key).expect(400);
    expect(res.body.code).toBe('VALIDATION_ERROR');
    expect(res.body.details[0].field).toBe('Idempotency-Key');
    expect(await prisma.idempotencyKey.count()).toBe(0);
  });
});
