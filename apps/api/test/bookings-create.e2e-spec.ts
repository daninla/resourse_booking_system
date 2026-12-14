import { TZDate } from '@date-fns/tz';
import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { format } from 'date-fns';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { zonedTimeToInstant } from '../src/common/time/zoned-time';
import { PrismaService } from '../src/prisma/prisma.service';
import { configureApp } from '../src/setup-app';
import { resetDb, time } from './utils/db';

const KYIV = 'Europe/Kyiv';
const DAY_MS = 24 * 3600_000;

/** A Kyiv calendar day `n` days from now. */
const kyivDay = (n: number) => format(new TZDate(Date.now() + n * DAY_MS, KYIV), 'yyyy-MM-dd');
const day = kyivDay(10);
/** 'HH:mm' on `day` in Kyiv → ISO instant. */
const at = (hhmm: string, d = day) => zonedTimeToInstant(d, hhmm, KYIV).toISOString();

describe('POST /bookings (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let jwt: JwtService;
  let roomId: string;
  const http = () => request(app.getHttpServer());

  /** Users are inserted directly and get a signed token: 20 argon2 registrations would be slow. */
  async function makeUser(email: string) {
    const user = await prisma.user.create({ data: { email, passwordHash: 'not-used' } });
    return { id: user.id, token: await jwt.signAsync({ sub: user.id, role: user.role }) };
  }

  const post = (token: string, body: object) =>
    http().post('/api/bookings').set('Authorization', `Bearer ${token}`).send(body);

  const body = (overrides: object = {}) => ({
    resourceId: roomId,
    startAt: at('10:00'),
    endAt: at('11:00'),
    title: 'Planning',
    ...overrides,
  });

  let alice: { id: string; token: string };
  let bob: { id: string; token: string };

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

  describe('happy path', () => {
    it('201 with the booking; audit row written in the same transaction', async () => {
      const res = await post(alice.token, body({ title: '  Planning  ' })).expect(201);
      expect(res.body).toEqual({
        id: expect.any(String),
        resourceId: roomId,
        userId: alice.id,
        title: 'Planning',
        startAt: at('10:00'),
        endAt: at('11:00'),
        status: 'ACTIVE',
        cancelledAt: null,
        cancelledBy: null,
        createdAt: expect.any(String),
        updatedAt: expect.any(String),
      });
      const audit = await prisma.auditLog.findMany({ where: { entityId: res.body.id } });
      expect(audit).toHaveLength(1);
      expect(audit[0]).toMatchObject({ action: 'booking.created', actorId: alice.id });
    });

    it('accepts any offset notation for the same instant', async () => {
      const startLocal = format(new TZDate(at('12:00'), KYIV), "yyyy-MM-dd'T'HH:mm:ssXXX"); // +02:00 / +03:00
      const res = await post(alice.token, body({ startAt: startLocal, endAt: at('12:30') })).expect(201);
      expect(res.body.startAt).toBe(at('12:00'));
    });

    it('back-to-back bookings do not overlap: [10:00, 11:00) and [11:00, 12:00)', async () => {
      await post(alice.token, body()).expect(201);
      await post(bob.token, body({ startAt: at('11:00'), endAt: at('12:00') })).expect(201);
      await post(bob.token, body({ startAt: at('09:00'), endAt: at('10:00') })).expect(201);
    });

    it('the booked slot shows up in availability', async () => {
      const created = await post(alice.token, body()).expect(201);
      const slots = (
        await http()
          .get(`/api/resources/${roomId}/availability?date=${day}`)
          .set('Authorization', `Bearer ${alice.token}`)
          .expect(200)
      ).body.slots as { local: string; status: string; bookingId?: string }[];
      expect(slots.find((s) => s.local === '10:00')).toMatchObject({ status: 'BOOKED', bookingId: created.body.id });
    });
  });

  describe('overlaps → 409 BOOKING_OVERLAP', () => {
    it.each([
      ['same interval', '10:00', '11:00'],
      ['inside', '10:15', '10:45'],
      ['covering', '09:45', '11:15'],
      ['overlapping the start', '09:30', '10:15'],
      ['overlapping the end', '10:45', '11:30'],
    ])('%s', async (_label, from, to) => {
      await post(alice.token, body()).expect(201);
      const res = await post(bob.token, body({ startAt: at(from), endAt: at(to) })).expect(409);
      expect(res.body).toEqual({ code: 'BOOKING_OVERLAP', message: 'This time slot is already booked for the resource' });
    });

    it('a cancelled booking does not block the slot', async () => {
      const first = await post(alice.token, body()).expect(201);
      await prisma.booking.update({
        where: { id: first.body.id },
        data: { status: 'CANCELLED', cancelledAt: new Date(), cancelledBy: alice.id },
      });
      await post(bob.token, body()).expect(201);
    });

    it('the same interval on another resource is fine', async () => {
      const other = await prisma.resource.create({
        data: { name: 'Other', type: 'DESK', capacity: 1, workStart: time('09:00'), workEnd: time('18:00') },
      });
      await post(alice.token, body()).expect(201);
      await post(bob.token, body({ resourceId: other.id })).expect(201);
    });
  });

  describe('concurrency', () => {
    it('20 parallel POSTs for the same slot by 20 users → exactly 1×201 and 19×409', async () => {
      const users = await Promise.all(Array.from({ length: 20 }, (_, i) => makeUser(`racer${i}@example.com`)));
      const results = await Promise.all(users.map((u) => post(u.token, body())));

      const statuses = results.map((r) => r.status).sort();
      expect(statuses.filter((s) => s === 201)).toHaveLength(1);
      expect(statuses.filter((s) => s === 409)).toHaveLength(19);
      for (const r of results.filter((x) => x.status === 409)) expect(r.body.code).toBe('BOOKING_OVERLAP');
      expect(await prisma.booking.count({ where: { resourceId: roomId, status: 'ACTIVE' } })).toBe(1);
    });

    it('20 parallel POSTs for the same slot by one user → exactly 1×201 and 19×409', async () => {
      const results = await Promise.all(Array.from({ length: 20 }, () => post(alice.token, body())));
      expect(results.filter((r) => r.status === 201)).toHaveLength(1);
      expect(results.filter((r) => r.status === 409)).toHaveLength(19);
    });

    it('6 parallel POSTs for different slots by one user → exactly 3 created, the limit holds', async () => {
      const hours = ['09:00', '10:00', '11:00', '12:00', '13:00', '14:00'];
      const results = await Promise.all(
        hours.map((h, i) => post(alice.token, body({ startAt: at(h), endAt: at(hours[i + 1] ?? '15:00') }))),
      );
      expect(results.filter((r) => r.status === 201)).toHaveLength(3);
      const rejected = results.filter((r) => r.status !== 201);
      expect(rejected).toHaveLength(3);
      for (const r of rejected) expect(r.body.code).toBe('ACTIVE_LIMIT_REACHED');
      expect(await prisma.booking.count({ where: { userId: alice.id } })).toBe(3);
    });
  });

  describe('active bookings limit (3 per user)', () => {
    const book = (token: string, from: string, to: string) =>
      post(token, body({ startAt: at(from), endAt: at(to) }));

    it('the 4th upcoming booking → 422 ACTIVE_LIMIT_REACHED; other users are not affected', async () => {
      await book(alice.token, '09:00', '10:00').expect(201);
      await book(alice.token, '10:00', '11:00').expect(201);
      await book(alice.token, '11:00', '12:00').expect(201);
      const res = await book(alice.token, '12:00', '13:00').expect(422);
      expect(res.body.code).toBe('ACTIVE_LIMIT_REACHED');
      await book(bob.token, '12:00', '13:00').expect(201);
    });

    it('cancelled and already finished bookings do not count', async () => {
      const mk = (startAt: Date, endAt: Date, extra: object = {}) =>
        prisma.booking.create({ data: { resourceId: roomId, userId: alice.id, title: 'x', startAt, endAt, ...extra } });
      const past = zonedTimeToInstant(kyivDay(-3), '10:00', KYIV);
      await mk(past, new Date(past.getTime() + 3600_000));
      await mk(new Date(at('14:00')), new Date(at('15:00')), { status: 'CANCELLED', cancelledAt: new Date(), cancelledBy: alice.id });
      await mk(new Date(at('15:00')), new Date(at('16:00')), { status: 'CANCELLED', cancelledAt: new Date(), cancelledBy: alice.id });

      await book(alice.token, '09:00', '10:00').expect(201);
      await book(alice.token, '10:00', '11:00').expect(201);
      await book(alice.token, '11:00', '12:00').expect(201);
      await book(alice.token, '12:00', '13:00').expect(422);
    });
  });

  describe('business rules → 422', () => {
    it.each([
      ['off the 15-minute grid', { startAt: at('10:05'), endAt: at('11:05') }, 'BOOKING_NOT_ALIGNED'],
      ['end before start', { startAt: at('11:00'), endAt: at('10:00') }, 'BOOKING_DURATION_INVALID'],
      ['longer than 4 hours', { startAt: at('09:00'), endAt: at('13:15') }, 'BOOKING_DURATION_INVALID'],
      ['in the past', { startAt: at('10:00', kyivDay(-1)), endAt: at('11:00', kyivDay(-1)) }, 'BOOKING_IN_PAST'],
      ['more than 30 days ahead', { startAt: at('10:00', kyivDay(32)), endAt: at('11:00', kyivDay(32)) }, 'BOOKING_TOO_FAR'],
      ['before opening', { startAt: at('08:30'), endAt: at('09:30') }, 'OUTSIDE_WORKING_HOURS'],
      ['past closing', { startAt: at('17:30'), endAt: at('18:15') }, 'OUTSIDE_WORKING_HOURS'],
    ])('%s → %s', async (_label, overrides, code) => {
      const res = await post(alice.token, body(overrides)).expect(422);
      expect(res.body.code).toBe(code);
      expect(await prisma.booking.count()).toBe(0);
    });

    it('exactly 4 hours is allowed', async () => {
      await post(alice.token, body({ startAt: at('09:00'), endAt: at('13:00') })).expect(201);
    });

    it('working hours are checked in the resource time zone', async () => {
      const ny = await prisma.resource.create({
        data: { name: 'NY', type: 'ROOM', capacity: 4, timezone: 'America/New_York', workStart: time('09:00'), workEnd: time('18:00') },
      });
      const nyAt = (hhmm: string) => zonedTimeToInstant(day, hhmm, 'America/New_York').toISOString();
      await post(alice.token, body({ resourceId: ny.id, startAt: nyAt('09:00'), endAt: nyAt('10:00') })).expect(201);
      // 10:00 Kyiv = 03:00/04:00 in New York: closed
      const res = await post(bob.token, body({ resourceId: ny.id })).expect(422);
      expect(res.body.code).toBe('OUTSIDE_WORKING_HOURS');
    });
  });

  describe('resource state', () => {
    it('deactivated resource → 409 RESOURCE_INACTIVE', async () => {
      await prisma.resource.update({ where: { id: roomId }, data: { isActive: false } });
      const res = await post(alice.token, body()).expect(409);
      expect(res.body.code).toBe('RESOURCE_INACTIVE');
    });

    it('a booking racing a deactivation waits for it and is rejected (no booking slips in)', async () => {
      let release!: () => void;
      const gate = new Promise<void>((resolve) => (release = resolve));
      let markLocked!: () => void;
      const locked = new Promise<void>((resolve) => (markLocked = resolve));

      // Plays the deactivation: lock the resource row, flip is_active, commit only when told to.
      const deactivation = prisma.$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT id FROM resources WHERE id = ${roomId}::uuid FOR UPDATE`;
          markLocked();
          await gate;
          await tx.resource.update({ where: { id: roomId }, data: { isActive: false } });
        },
        { timeout: 15_000 },
      );

      await locked; // the row is ours before the POST starts
      const booking = post(alice.token, body()).then((res) => res);

      const deadline = Date.now() + 10_000;
      for (;;) {
        const [{ waiting }] = await prisma.$queryRaw<{ waiting: number }[]>`
          SELECT count(*)::int AS waiting FROM pg_stat_activity
          WHERE wait_event_type = 'Lock' AND query ILIKE '%FROM resources%FOR SHARE%'`;
        if (waiting > 0) break;
        if (Date.now() > deadline) throw new Error('the booking never waited for the resource lock');
        await new Promise((r) => setTimeout(r, 20));
      }

      release();
      await deactivation;
      const res = await booking;
      // Without FOR SHARE the booking would read the old is_active = true and be created.
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('RESOURCE_INACTIVE');
      expect(await prisma.booking.count()).toBe(0);
    });

    it('unknown resource → 404', async () => {
      await post(alice.token, body({ resourceId: '7d0c4c1e-3b0a-4c39-9a52-0d0f6a3c2b11' })).expect(404);
    });
  });

  describe('malformed requests → 400 VALIDATION_ERROR', () => {
    it.each([
      ['time without a zone', { startAt: `${day}T10:00:00` }, 'startAt'],
      ['not a date', { endAt: 'tomorrow' }, 'endAt'],
      ['resourceId not a uuid', { resourceId: 'room-1' }, 'resourceId'],
      ['blank title', { title: '   ' }, 'title'],
      ['missing title', { title: undefined }, 'title'],
      ['unexpected field', { userId: '7d0c4c1e-3b0a-4c39-9a52-0d0f6a3c2b11' }, 'userId'],
    ])('%s', async (_label, overrides, field) => {
      const res = await post(alice.token, body(overrides)).expect(400);
      expect(res.body.code).toBe('VALIDATION_ERROR');
      expect(res.body.details.map((d: { field: string }) => d.field)).toContain(field);
    });

    it('unauthenticated → 401', async () => {
      await http().post('/api/bookings').send(body()).expect(401);
    });
  });
});
