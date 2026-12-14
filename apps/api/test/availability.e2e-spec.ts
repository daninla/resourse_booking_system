import { TZDate } from '@date-fns/tz';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { format } from 'date-fns';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';
import { zonedTimeToInstant } from '../src/resources/availability';
import { configureApp } from '../src/setup-app';
import { resetDb, time } from './utils/db';

const KYIV = 'Europe/Kyiv';

interface SlotBody {
  startAt: string;
  endAt: string;
  local: string;
  status: string;
  mine?: boolean;
  bookingId?: string;
}

describe('GET /resources/:id/availability (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let userToken: string;
  let otherToken: string;
  let adminToken: string;
  let userId: string;
  let otherId: string;
  const http = () => request(app.getHttpServer());
  const password = 'correct horse battery';

  /** A day 10 days from now, as a calendar date in Kyiv: inside the booking horizon. */
  const day = format(new TZDate(Date.now() + 10 * 24 * 3600_000, KYIV), 'yyyy-MM-dd');

  const availability = (token: string, resourceId: string, date: string) =>
    http().get(`/api/resources/${resourceId}/availability?date=${date}`).set('Authorization', `Bearer ${token}`);

  const register = async (email: string) => {
    const res = await http().post('/api/auth/register').send({ email, password }).expect(201);
    return { token: res.body.accessToken as string, id: res.body.user.id as string };
  };

  const book = (resourceId: string, user: string, from: string, to: string, extra: object = {}) =>
    prisma.booking.create({
      data: {
        resourceId,
        userId: user,
        title: 't',
        startAt: zonedTimeToInstant(day, from, KYIV),
        endAt: zonedTimeToInstant(day, to, KYIV),
        ...extra,
      },
    });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);
    await resetDb(prisma);

    ({ token: userToken, id: userId } = await register('user@example.com'));
    ({ token: otherToken, id: otherId } = await register('other@example.com'));
    const admin = await register('admin@example.com');
    await prisma.user.update({ where: { id: admin.id }, data: { role: 'ADMIN' } });
    adminToken = (await http().post('/api/auth/login').send({ email: 'admin@example.com', password }).expect(200)).body
      .accessToken;
  });

  beforeEach(async () => {
    await prisma.$executeRawUnsafe('TRUNCATE bookings, resources CASCADE');
  });

  afterAll(async () => {
    await app?.close();
  });

  const room = (extra: object = {}) =>
    prisma.resource.create({
      data: { name: 'Room', type: 'ROOM', capacity: 6, workStart: time('09:00'), workEnd: time('18:00'), ...extra },
    });

  it('returns every slot of the working day with booking status; own bookings carry mine + bookingId', async () => {
    const r = await room();
    const mine = await book(r.id, userId, '10:00', '11:00');
    await book(r.id, otherId, '14:00', '14:30');
    await book(r.id, otherId, '15:00', '16:00', { status: 'CANCELLED', cancelledAt: new Date() });

    const res = await availability(userToken, r.id, day).expect(200);
    expect(res.body).toMatchObject({
      resourceId: r.id,
      date: day,
      timezone: KYIV,
      workingHours: { start: '09:00', end: '18:00' },
      slotMinutes: 15,
    });
    const slots: SlotBody[] = res.body.slots;
    expect(slots).toHaveLength(36);
    expect(slots[0].startAt).toBe(zonedTimeToInstant(day, '09:00', KYIV).toISOString());

    const by = (local: string) => slots.find((s) => s.local === local)!;
    for (const l of ['10:00', '10:15', '10:30', '10:45']) {
      expect(by(l)).toMatchObject({ status: 'BOOKED', mine: true, bookingId: mine.id });
    }
    expect(by('11:00').status).toBe('FREE'); // [10:00, 11:00) ends before 11:00
    expect(by('14:00')).toEqual(expect.objectContaining({ status: 'BOOKED' }));
    expect(by('14:00')).not.toHaveProperty('bookingId'); // someone else's: no id leaks
    expect(by('15:00').status).toBe('FREE'); // cancelled bookings free the slot
    expect(slots.filter((s) => s.status === 'BOOKED')).toHaveLength(6);
  });

  it('the other user sees the same slots as BOOKED without ownership details', async () => {
    const r = await room();
    await book(r.id, userId, '10:00', '11:00');
    const slots: SlotBody[] = (await availability(otherToken, r.id, day).expect(200)).body.slots;
    const booked = slots.filter((s) => s.status === 'BOOKED');
    expect(booked).toHaveLength(4);
    for (const s of booked) expect(s).not.toHaveProperty('mine');
  });

  it('works in the resource time zone, not the server’s', async () => {
    const r = await room({ timezone: 'America/New_York' });
    const slots: SlotBody[] = (await availability(userToken, r.id, day).expect(200)).body.slots;
    expect(slots[0].local).toBe('09:00');
    expect(slots[0].startAt).toBe(zonedTimeToInstant(day, '09:00', 'America/New_York').toISOString());
  });

  it('DST spring-forward day in Kyiv: 00:00–06:00 has 20 real slots (03:xx skipped)', async () => {
    const r = await room({ workStart: time('00:00'), workEnd: time('06:00') });
    const slots: SlotBody[] = (await availability(userToken, r.id, '2027-03-28').expect(200)).body.slots;
    expect(slots).toHaveLength(20);
    expect(slots.map((s) => s.local)).not.toContain('03:00');
  });

  it('past days are PAST, days beyond 30 days are TOO_FAR', async () => {
    const r = await room();
    const past: SlotBody[] = (await availability(userToken, r.id, '2020-01-01').expect(200)).body.slots;
    expect(new Set(past.map((s) => s.status))).toEqual(new Set(['PAST']));
    const far = format(new TZDate(Date.now() + 40 * 24 * 3600_000, KYIV), 'yyyy-MM-dd');
    const tooFar: SlotBody[] = (await availability(userToken, r.id, far).expect(200)).body.slots;
    expect(new Set(tooFar.map((s) => s.status))).toEqual(new Set(['TOO_FAR']));
  });

  it('deactivated resource: 404 for a user, visible to an admin', async () => {
    const r = await room({ isActive: false });
    await availability(userToken, r.id, day).expect(404);
    await availability(adminToken, r.id, day).expect(200);
  });

  it.each([
    ['impossible date', '2027-02-30'],
    ['wrong format', '28.03.2027'],
    ['missing', ''],
  ])('%s → 400 VALIDATION_ERROR', async (_label, date) => {
    const r = await room();
    const res = await availability(userToken, r.id, date).expect(400);
    expect(res.body.code).toBe('VALIDATION_ERROR');
    expect(res.body.details[0].field).toBe('date');
  });

  it('unknown resource → 404, unauthenticated → 401', async () => {
    await availability(userToken, '7d0c4c1e-3b0a-4c39-9a52-0d0f6a3c2b11', day).expect(404);
    await http().get(`/api/resources/7d0c4c1e-3b0a-4c39-9a52-0d0f6a3c2b11/availability?date=${day}`).expect(401);
  });
});
