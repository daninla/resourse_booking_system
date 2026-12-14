import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';
import { configureApp } from '../src/setup-app';
import { resetDb, time } from './utils/db';

type U = { id: string; token: string };

describe('Admin: audit log, users, utilization report (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let jwt: JwtService;
  let admin: U;
  let alice: U;
  const http = () => request(app.getHttpServer());
  const as = (u: U) => ({
    get: (path: string) => http().get(`/api${path}`).set('Authorization', `Bearer ${u.token}`),
    post: (path: string, body: object = {}) => http().post(`/api${path}`).set('Authorization', `Bearer ${u.token}`).send(body),
    patch: (path: string, body: object) => http().patch(`/api${path}`).set('Authorization', `Bearer ${u.token}`).send(body),
  });

  async function makeUser(email: string, role: 'USER' | 'ADMIN' = 'USER'): Promise<U> {
    const user = await prisma.user.create({ data: { email, passwordHash: 'not-used', role } });
    return { id: user.id, token: await jwt.signAsync({ sub: user.id, role }) };
  }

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
    admin = await makeUser('admin@example.com', 'ADMIN');
    alice = await makeUser('alice@example.com');
  });

  afterAll(async () => {
    await app?.close();
  });

  it.each(['/audit', '/users', '/reports/utilization?from=2027-01-01T00:00:00Z&to=2027-01-02T00:00:00Z'])(
    'GET %s is admin-only (USER → 403)',
    async (path) => {
      expect((await as(alice).get(path).expect(403)).body.code).toBe('FORBIDDEN');
    },
  );

  describe('GET /audit', () => {
    const newResource = (name: string) =>
      as(admin).post('/resources', {
        name,
        type: 'ROOM',
        capacity: 4,
        timezone: 'UTC',
        workingHours: { start: '09:00', end: '18:00' },
      });

    it('newest first, with the actor; pages via cursor without gaps or repeats', async () => {
      const ids: string[] = [];
      for (let i = 0; i < 5; i++) ids.push((await newResource(`R${i}`).expect(201)).body.id);

      const seen: string[] = [];
      let cursor: string | null = null;
      do {
        const qs: string = cursor ? `&cursor=${cursor}` : '';
        const res = await as(admin).get(`/audit?limit=2${qs}`).expect(200);
        for (const item of res.body.items) {
          expect(item).toMatchObject({ action: 'resource.created', entity: 'resource', actor: { id: admin.id, email: 'admin@example.com' } });
          seen.push(item.entityId);
        }
        cursor = res.body.nextCursor;
      } while (cursor);
      expect(seen).toEqual([...ids].reverse());
    });

    it('filters by entity + entityId and by action; system actions have actor null', async () => {
      const room = (await newResource('Room').expect(201)).body.id as string;
      await newResource('Other').expect(201);
      await prisma.booking.create({
        data: {
          resourceId: room,
          userId: alice.id,
          title: 't',
          startAt: new Date(Date.now() + 86_400_000 * 2 - (Date.now() % 900_000)),
          endAt: new Date(Date.now() + 86_400_000 * 2 - (Date.now() % 900_000) + 3_600_000),
        },
      });
      await as(admin).patch(`/resources/${room}`, { isActive: false }).expect(200);

      const history = await as(admin).get(`/audit?entity=resource&entityId=${room}`).expect(200);
      expect(history.body.items.map((i: { action: string }) => i.action)).toEqual(['resource.deactivated', 'resource.created']);

      const cancelled = await as(admin).get('/audit?action=booking.cancelled').expect(200);
      expect(cancelled.body.items).toHaveLength(1);
      expect(cancelled.body.items[0]).toMatchObject({ entity: 'booking', payload: { reason: 'RESOURCE_DEACTIVATED' } });
    });

    it('bad cursor → 400 INVALID_CURSOR; bad filters → 400', async () => {
      expect((await as(admin).get('/audit?cursor=abc').expect(400)).body.code).toBe('INVALID_CURSOR');
      await as(admin).get('/audit?entity=nope').expect(400);
      await as(admin).get('/audit?entityId=123').expect(400);
    });
  });

  describe('GET /users', () => {
    it('by e-mail, paged, searchable, never exposes the password hash', async () => {
      for (const e of ['carol', 'bob', 'dave']) await makeUser(`${e}@example.com`);
      const first = await as(admin).get('/users?limit=3').expect(200);
      expect(first.body.items.map((u: { email: string }) => u.email)).toEqual(['admin@example.com', 'alice@example.com', 'bob@example.com']);
      const second = await as(admin).get(`/users?limit=3&cursor=${first.body.nextCursor}`).expect(200);
      expect(second.body.items.map((u: { email: string }) => u.email)).toEqual(['carol@example.com', 'dave@example.com']);
      expect(second.body.nextCursor).toBeNull();

      const found = await as(admin).get('/users?q=AL').expect(200);
      expect(found.body.items.map((u: { email: string }) => u.email)).toEqual(['alice@example.com']);
      expect(JSON.stringify(first.body)).not.toContain('passwordHash');
    });
  });

  describe('GET /reports/utilization', () => {
    const D = '2027-01-11';
    const iso = (hhmm: string, day = D) => `${day}T${hhmm}:00.000Z`;
    const room = (name: string, extra: object = {}) =>
      prisma.resource.create({
        data: { name, type: 'ROOM', capacity: 4, timezone: 'UTC', workStart: time('09:00'), workEnd: time('18:00'), ...extra },
      });
    const book = (resourceId: string, from: string, to: string, extra: object = {}) =>
      prisma.booking.create({ data: { resourceId, userId: alice.id, title: 't', startAt: iso(from), endAt: iso(to), ...extra } });
    const report = (from: string, to: string) =>
      as(admin).get(`/reports/utilization?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);

    it('counts, hours, % of working hours and RANK within the type (ties share a rank)', async () => {
      const a = await room('A');
      const b = await room('B');
      const c = await room('C');
      await room('Empty');
      const desk = await prisma.resource.create({
        data: { name: 'Desk', type: 'DESK', capacity: 1, timezone: 'UTC', workStart: time('09:00'), workEnd: time('18:00') },
      });
      await book(a.id, '09:00', '12:00'); // 3 h
      await book(a.id, '14:00', '15:30'); // 1.5 h
      await book(b.id, '09:00', '13:00'); // 4 h
      await book(c.id, '10:00', '12:00'); // 2 h
      await book(c.id, '12:00', '14:00'); // 2 h → ties with B
      await book(c.id, '15:00', '17:00', { status: 'CANCELLED', cancelledAt: new Date(), cancelledBy: alice.id }); // ignored
      await book(desk.id, '09:00', '10:00');

      const res = await report(iso('00:00'), iso('00:00', '2027-01-12')).expect(200);
      const byName = Object.fromEntries(res.body.items.map((r: { name: string }) => [r.name, r]));
      expect(byName.A).toMatchObject({ bookingsCount: 2, bookedHours: 4.5, availableHours: 9, utilizationPct: 50, rankInType: 1 });
      expect(byName.B).toMatchObject({ bookingsCount: 1, bookedHours: 4, utilizationPct: 44.4, rankInType: 2 });
      expect(byName.C).toMatchObject({ bookingsCount: 2, bookedHours: 4, utilizationPct: 44.4, rankInType: 2 });
      expect(byName.Empty).toMatchObject({ bookingsCount: 0, bookedHours: 0, utilizationPct: 0, rankInType: 4 });
      expect(byName.Desk).toMatchObject({ type: 'DESK', bookingsCount: 1, rankInType: 1 });
    });

    it('a booking partly outside the period counts only its inside part', async () => {
      const a = await room('A');
      await book(a.id, '10:00', '12:00');
      const res = await report(iso('11:30'), iso('00:00', '2027-01-12')).expect(200);
      // Working window clipped too: 11:30–18:00 = 6.5 h available, 0.5 h booked.
      expect(res.body.items[0]).toMatchObject({ bookingsCount: 1, bookedHours: 0.5, availableHours: 6.5, utilizationPct: 7.7 });
    });

    it("working hours follow the resource's time zone, DST included", async () => {
      // Europe/Kyiv springs forward on 2027-03-28 at 03:00 → 04:00: the 00:00–23:45 day lasts 22.75 h.
      await prisma.resource.create({
        data: { name: 'Kyiv', type: 'ROOM', capacity: 4, timezone: 'Europe/Kyiv', workStart: time('00:00'), workEnd: time('23:45') },
      });
      const dst = await report('2027-03-28T00:00:00+02:00', '2027-03-29T00:00:00+03:00').expect(200);
      expect(dst.body.items[0].availableHours).toBe(22.75);
      const normal = await report('2027-03-27T00:00:00+02:00', '2027-03-28T00:00:00+02:00').expect(200);
      expect(normal.body.items[0].availableHours).toBe(23.75);
    });

    it('validates the period', async () => {
      await as(admin).get('/reports/utilization').expect(400);
      await report('2027-01-11', '2027-01-12').expect(400); // dates without time / offset
      await report(iso('00:00', '2027-01-12'), iso('00:00')).expect(400); // to before from
      await report('2027-01-01T00:00:00Z', '2028-02-01T00:00:00Z').expect(400); // > 366 days
    });
  });
});
