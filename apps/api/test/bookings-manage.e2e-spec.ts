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
const kyivDay = (n: number) => format(new TZDate(Date.now() + n * DAY_MS, KYIV), 'yyyy-MM-dd');
const day = kyivDay(10);
const at = (hhmm: string, d = day) => zonedTimeToInstant(d, hhmm, KYIV);
const gridNow = () => new Date(Math.floor(Date.now() / 900_000) * 900_000);

type U = { id: string; token: string };

describe('Bookings: cancel, reschedule, lists (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let jwt: JwtService;
  let roomId: string;
  let alice: U;
  let bob: U;
  let admin: U;
  const http = () => request(app.getHttpServer());

  async function makeUser(email: string, role: 'USER' | 'ADMIN' = 'USER'): Promise<U> {
    const user = await prisma.user.create({ data: { email, passwordHash: 'not-used', role } });
    return { id: user.id, token: await jwt.signAsync({ sub: user.id, role }) };
  }

  const as = (u: U) => ({
    get: (path: string) => http().get(`/api${path}`).set('Authorization', `Bearer ${u.token}`),
    post: (path: string, body: object = {}) => http().post(`/api${path}`).set('Authorization', `Bearer ${u.token}`).send(body),
    patch: (path: string, body: object) => http().patch(`/api${path}`).set('Authorization', `Bearer ${u.token}`).send(body),
  });

  /** Direct insert: lets tests create bookings in the past or beyond the per-user limit. */
  const insert = (user: U, startAt: Date, endAt: Date, extra: object = {}) =>
    prisma.booking.create({ data: { resourceId: roomId, userId: user.id, title: 't', startAt, endAt, ...extra } });

  const statusOf = async (id: string) => (await prisma.booking.findUniqueOrThrow({ where: { id } })).status;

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
    admin = await makeUser('admin@example.com', 'ADMIN');
    roomId = (
      await prisma.resource.create({
        data: { name: 'Room', type: 'ROOM', capacity: 6, workStart: time('09:00'), workEnd: time('18:00') },
      })
    ).id;
  });

  afterAll(async () => {
    await app?.close();
  });

  describe('POST /bookings/:id/cancel', () => {
    it('the author cancels: status changes, row stays, slot is free again, audited', async () => {
      const b = await insert(alice, at('10:00'), at('11:00'));
      const res = await as(alice).post(`/bookings/${b.id}/cancel`).expect(200);
      expect(res.body).toMatchObject({ id: b.id, status: 'CANCELLED', cancelledBy: alice.id });
      expect(res.body.cancelledAt).not.toBeNull();

      await as(bob).post('/bookings', { resourceId: roomId, startAt: at('10:00'), endAt: at('11:00'), title: 'x' }).expect(201);
      const audit = await prisma.auditLog.findFirstOrThrow({ where: { entityId: b.id } });
      expect(audit).toMatchObject({ action: 'booking.cancelled', actorId: alice.id });
      expect(audit.payload).toMatchObject({ reason: 'AUTHOR' });
    });

    it('the author cannot cancel less than 15 minutes before the start → 422; an admin can', async () => {
      const start = gridNow(); // started at most 15 minutes ago
      const b = await insert(alice, start, new Date(start.getTime() + 3600_000));
      const res = await as(alice).post(`/bookings/${b.id}/cancel`).expect(422);
      expect(res.body.code).toBe('CANCELLATION_TOO_LATE');

      const byAdmin = await as(admin).post(`/bookings/${b.id}/cancel`).expect(200);
      expect(byAdmin.body.cancelledBy).toBe(admin.id);
    });

    it("another user's booking → 403, unchanged", async () => {
      const b = await insert(alice, at('10:00'), at('11:00'));
      expect((await as(bob).post(`/bookings/${b.id}/cancel`).expect(403)).body.code).toBe('FORBIDDEN');
      expect(await statusOf(b.id)).toBe('ACTIVE');
    });

    it('already cancelled → 409 BOOKING_NOT_ACTIVE; unknown → 404', async () => {
      const b = await insert(alice, at('10:00'), at('11:00'));
      await as(alice).post(`/bookings/${b.id}/cancel`).expect(200);
      expect((await as(alice).post(`/bookings/${b.id}/cancel`).expect(409)).body.code).toBe('BOOKING_NOT_ACTIVE');
      await as(alice).post('/bookings/7d0c4c1e-3b0a-4c39-9a52-0d0f6a3c2b11/cancel').expect(404);
    });
  });

  describe('PATCH /bookings/:id (reschedule)', () => {
    const move = (u: U, id: string, from: string, to: string, d = day) =>
      as(u).patch(`/bookings/${id}`, { startAt: at(from, d).toISOString(), endAt: at(to, d).toISOString() });

    it('moves the same booking; the old slot is freed; audited with from/to', async () => {
      const b = await insert(alice, at('10:00'), at('11:00'));
      const res = await move(alice, b.id, '14:00', '15:30').expect(200);
      expect(res.body).toMatchObject({ id: b.id, startAt: at('14:00').toISOString(), endAt: at('15:30').toISOString(), status: 'ACTIVE' });
      expect(await prisma.booking.count()).toBe(1);

      await as(bob).post('/bookings', { resourceId: roomId, startAt: at('10:00'), endAt: at('11:00'), title: 'x' }).expect(201);
      const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: 'booking.rescheduled' } });
      expect(audit.payload).toEqual({
        from: { resourceId: roomId, startAt: at('10:00').toISOString(), endAt: at('11:00').toISOString() },
        to: { resourceId: roomId, startAt: at('14:00').toISOString(), endAt: at('15:30').toISOString() },
      });
    });

    describe('to another resource', () => {
      const makeRoom = (data: object = {}) =>
        prisma.resource.create({
          data: { name: 'Room 2', type: 'ROOM', capacity: 4, workStart: time('09:00'), workEnd: time('18:00'), ...data },
        });
      const moveTo = (u: U, id: string, resourceId: string, from: string, to: string) =>
        as(u).patch(`/bookings/${id}`, { resourceId, startAt: at(from).toISOString(), endAt: at(to).toISOString() });

      it('moves the same row to the other resource; the old slot is freed; audited', async () => {
        const other = await makeRoom();
        const b = await insert(alice, at('10:00'), at('11:00'));
        const res = await moveTo(alice, b.id, other.id, '10:00', '11:00').expect(200);
        expect(res.body).toMatchObject({ id: b.id, resourceId: other.id, status: 'ACTIVE' });
        await as(bob).post('/bookings', { resourceId: roomId, startAt: at('10:00'), endAt: at('11:00'), title: 'x' }).expect(201);
        const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: 'booking.rescheduled' } });
        expect(audit.payload).toMatchObject({ from: { resourceId: roomId }, to: { resourceId: other.id } });
      });

      it("onto a busy slot of the other resource → 409, nothing changes", async () => {
        const other = await makeRoom();
        await prisma.booking.create({
          data: { resourceId: other.id, userId: bob.id, title: 't', startAt: at('10:00'), endAt: at('11:00') },
        });
        const b = await insert(alice, at('10:00'), at('11:00'));
        expect((await moveTo(alice, b.id, other.id, '10:30', '11:30').expect(409)).body.code).toBe('BOOKING_OVERLAP');
        expect((await prisma.booking.findUniqueOrThrow({ where: { id: b.id } })).resourceId).toBe(roomId);
      });

      it("the target's own working hours apply; inactive target → 409; unknown → 404", async () => {
        const early = await makeRoom({ workStart: time('07:00'), workEnd: time('12:00') });
        const b = await insert(alice, at('10:00'), at('11:00'));
        expect((await moveTo(alice, b.id, early.id, '12:00', '13:00').expect(422)).body.code).toBe('OUTSIDE_WORKING_HOURS');
        const inactive = await makeRoom({ isActive: false });
        expect((await moveTo(alice, b.id, inactive.id, '10:00', '11:00').expect(409)).body.code).toBe('RESOURCE_INACTIVE');
        await moveTo(alice, b.id, '7d0c4c1e-3b0a-4c39-9a52-0d0f6a3c2b11', '10:00', '11:00').expect(404);
      });
    });

    it('may overlap its own old interval (no conflict with itself)', async () => {
      const b = await insert(alice, at('10:00'), at('11:00'));
      await move(alice, b.id, '10:30', '11:30').expect(200);
    });

    it('can change the title too', async () => {
      const b = await insert(alice, at('10:00'), at('11:00'));
      const res = await as(alice)
        .patch(`/bookings/${b.id}`, { startAt: at('12:00').toISOString(), endAt: at('13:00').toISOString(), title: ' Retro ' })
        .expect(200);
      expect(res.body.title).toBe('Retro');
    });

    it("onto someone else's booking → 409 BOOKING_OVERLAP, nothing changes", async () => {
      const mine = await insert(alice, at('10:00'), at('11:00'));
      await insert(bob, at('14:00'), at('15:00'));
      expect((await move(alice, mine.id, '14:30', '15:30').expect(409)).body.code).toBe('BOOKING_OVERLAP');
      const after = await prisma.booking.findUniqueOrThrow({ where: { id: mine.id } });
      expect(after.startAt.toISOString()).toBe(at('10:00').toISOString());
    });

    it('works at the per-user limit (the count does not change)', async () => {
      const b = await insert(alice, at('09:00'), at('10:00'));
      await insert(alice, at('10:00'), at('11:00'));
      await insert(alice, at('11:00'), at('12:00'));
      await move(alice, b.id, '15:00', '16:00').expect(200);
    });

    it('only the author: another user and even an admin get 403', async () => {
      const b = await insert(alice, at('10:00'), at('11:00'));
      await move(bob, b.id, '14:00', '15:00').expect(403);
      await move(admin, b.id, '14:00', '15:00').expect(403);
    });

    it.each([
      ['outside working hours', '17:30', '18:30', 422, 'OUTSIDE_WORKING_HOURS'],
      ['off the grid', '14:10', '15:10', 422, 'BOOKING_NOT_ALIGNED'],
      ['longer than 4 hours', '09:00', '13:15', 422, 'BOOKING_DURATION_INVALID'],
    ])('new interval %s → %i %s', async (_label, from, to, status, code) => {
      const b = await insert(alice, at('10:00'), at('11:00'));
      expect((await move(alice, b.id, from, to).expect(status)).body.code).toBe(code);
    });

    it('into the past → 422 BOOKING_IN_PAST', async () => {
      const b = await insert(alice, at('10:00'), at('11:00'));
      expect((await move(alice, b.id, '10:00', '11:00', kyivDay(-1)).expect(422)).body.code).toBe('BOOKING_IN_PAST');
    });

    it('a booking that already started → 422 BOOKING_ALREADY_STARTED', async () => {
      const start = gridNow();
      const b = await insert(alice, start, new Date(start.getTime() + 3600_000));
      expect((await move(alice, b.id, '10:00', '11:00').expect(422)).body.code).toBe('BOOKING_ALREADY_STARTED');
    });

    it('cancelled → 409 BOOKING_NOT_ACTIVE; deactivated resource → 409 RESOURCE_INACTIVE', async () => {
      const cancelled = await insert(alice, at('10:00'), at('11:00'), {
        status: 'CANCELLED',
        cancelledAt: new Date(),
        cancelledBy: alice.id,
      });
      expect((await move(alice, cancelled.id, '12:00', '13:00').expect(409)).body.code).toBe('BOOKING_NOT_ACTIVE');

      const active = await insert(alice, at('14:00'), at('15:00'));
      await prisma.resource.update({ where: { id: roomId }, data: { isActive: false } });
      expect((await move(alice, active.id, '15:00', '16:00').expect(409)).body.code).toBe('RESOURCE_INACTIVE');
    });

    it('two users moving into the same free slot at once → one 200, one 409', async () => {
      const a = await insert(alice, at('09:00'), at('10:00'));
      const b = await insert(bob, at('11:00'), at('12:00'));
      const [ra, rb] = await Promise.all([move(alice, a.id, '15:00', '16:00'), move(bob, b.id, '15:00', '16:00')]);
      expect([ra.status, rb.status].sort()).toEqual([200, 409]);
    });
  });

  describe('lists', () => {
    it('GET /bookings/me (upcoming): own, not ended, soonest first, with resource; pages without gaps', async () => {
      const ids = [];
      for (const h of ['15:00', '09:00', '12:00', '10:00', '11:00']) {
        ids.push((await insert(alice, at(h), new Date(at(h).getTime() + 3600_000))).id);
      }
      await insert(bob, at('13:00'), at('14:00'));
      const past = at('10:00', kyivDay(-2));
      await insert(alice, past, new Date(past.getTime() + 3600_000));

      const seen: { id: string; startAt: string }[] = [];
      let cursor: string | null = null;
      let pages = 0;
      do {
        const qs: string = cursor ? `&cursor=${cursor}` : '';
        const res = await as(alice).get(`/bookings/me?limit=2${qs}`).expect(200);
        seen.push(...res.body.items);
        expect(res.body.items[0].resource).toEqual({ id: roomId, name: 'Room', type: 'ROOM', timezone: KYIV });
        cursor = res.body.nextCursor;
        pages++;
      } while (cursor);
      expect(pages).toBe(3);
      expect(seen.map((b) => b.startAt)).toEqual(
        ['09:00', '10:00', '11:00', '12:00', '15:00'].map((h) => at(h).toISOString()),
      );
    });

    it('GET /bookings/me?scope=past: ended ones, latest first; status filter', async () => {
      for (const n of [-3, -1, -2]) {
        const s = at('10:00', kyivDay(n));
        await insert(alice, s, new Date(s.getTime() + 3600_000));
      }
      const upcoming = await insert(alice, at('10:00'), at('11:00'), { status: 'CANCELLED', cancelledAt: new Date(), cancelledBy: alice.id });

      const past = await as(alice).get('/bookings/me?scope=past').expect(200);
      expect(past.body.items.map((b: { startAt: string }) => b.startAt)).toEqual(
        [-1, -2, -3].map((n) => at('10:00', kyivDay(n)).toISOString()),
      );
      const cancelled = await as(alice).get('/bookings/me?status=CANCELLED').expect(200);
      expect(cancelled.body.items.map((b: { id: string }) => b.id)).toEqual([upcoming.id]);
    });

    it('GET /bookings (admin): 403 for users; filters; includes the author', async () => {
      await as(alice).get('/bookings').expect(403);
      const other = await prisma.resource.create({
        data: { name: 'Other', type: 'DESK', capacity: 1, workStart: time('09:00'), workEnd: time('18:00') },
      });
      await insert(alice, at('09:00'), at('10:00'));
      await insert(bob, at('10:00'), at('11:00'));
      await prisma.booking.create({
        data: { resourceId: other.id, userId: bob.id, title: 't', startAt: at('12:00'), endAt: at('13:00') },
      });

      const all = await as(admin).get('/bookings').expect(200);
      expect(all.body.items).toHaveLength(3);
      expect(all.body.items[0].user).toEqual({ id: alice.id, email: 'alice@example.com' });

      const byBob = await as(admin).get(`/bookings?userId=${bob.id}`).expect(200);
      expect(byBob.body.items).toHaveLength(2);
      const byRes = await as(admin).get(`/bookings?resourceId=${other.id}`).expect(200);
      expect(byRes.body.items).toHaveLength(1);
      const window = await as(admin)
        .get(`/bookings?from=${encodeURIComponent(at('09:30').toISOString())}&to=${encodeURIComponent(at('12:00').toISOString())}`)
        .expect(200);
      expect(window.body.items).toHaveLength(2); // 09–10 overlaps 09:30; 12–13 starts at `to` (excluded)
    });

    it('GET /bookings/:id: author and admin see it, another user gets 404', async () => {
      const b = await insert(alice, at('10:00'), at('11:00'));
      expect((await as(alice).get(`/bookings/${b.id}`).expect(200)).body.resource.name).toBe('Room');
      await as(admin).get(`/bookings/${b.id}`).expect(200);
      await as(bob).get(`/bookings/${b.id}`).expect(404);
    });

    it('bad cursor → 400 INVALID_CURSOR; bad scope → 400', async () => {
      expect((await as(alice).get('/bookings/me?cursor=abc').expect(400)).body.code).toBe('INVALID_CURSOR');
      await as(alice).get('/bookings/me?scope=all').expect(400);
    });
  });
});
