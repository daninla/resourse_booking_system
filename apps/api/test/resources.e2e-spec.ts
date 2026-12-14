import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';
import { configureApp } from '../src/setup-app';
import { resetDb, time } from './utils/db';

const MIN = 60_000;

describe('Resources (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let userToken: string;
  let adminToken: string;
  let userId: string;
  let adminId: string;
  const http = () => request(app.getHttpServer());
  const password = 'correct horse battery';

  const as = (token: string) => ({
    get: (path: string) => http().get(`/api${path}`).set('Authorization', `Bearer ${token}`),
    post: (path: string, body: object) =>
      http().post(`/api${path}`).set('Authorization', `Bearer ${token}`).send(body),
    patch: (path: string, body: object) =>
      http().patch(`/api${path}`).set('Authorization', `Bearer ${token}`).send(body),
  });

  const validBody = (overrides: object = {}) => ({
    name: 'Room A',
    type: 'ROOM',
    capacity: 8,
    workingHours: { start: '09:00', end: '18:00' },
    ...overrides,
  });

  /** Inserts a resource directly (fast, no audit): for list fixtures. */
  const seedResource = (name: string, extra: object = {}) =>
    prisma.resource.create({
      data: { name, type: 'ROOM', capacity: 4, workStart: time('08:00'), workEnd: time('20:00'), ...extra },
    });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);

    await resetDb(prisma);
    const user = await http().post('/api/auth/register').send({ email: 'user@example.com', password }).expect(201);
    userToken = user.body.accessToken;
    userId = user.body.user.id;

    const admin = await http().post('/api/auth/register').send({ email: 'admin@example.com', password }).expect(201);
    adminId = admin.body.user.id;
    await prisma.user.update({ where: { id: adminId }, data: { role: 'ADMIN' } });
    adminToken = (
      await http().post('/api/auth/login').send({ email: 'admin@example.com', password }).expect(200)
    ).body.accessToken;
  });

  beforeEach(async () => {
    await prisma.$executeRawUnsafe('TRUNCATE audit_logs, bookings, resources CASCADE');
  });

  afterAll(async () => {
    await app?.close();
  });

  describe('access', () => {
    it('every route requires authentication', async () => {
      await http().get('/api/resources').expect(401);
      await http().post('/api/resources').send(validBody()).expect(401);
    });

    it('USER cannot create or update → 403', async () => {
      await as(userToken).post('/resources', validBody()).expect(403);
      const r = await seedResource('X');
      await as(userToken).patch(`/resources/${r.id}`, { name: 'Y' }).expect(403);
      expect((await prisma.resource.findUniqueOrThrow({ where: { id: r.id } })).name).toBe('X');
    });
  });

  describe('POST /resources', () => {
    it('ADMIN creates a resource; defaults applied; audit row written', async () => {
      const res = await as(adminToken).post('/resources', validBody({ name: '  Room A  ' })).expect(201);
      expect(res.body).toEqual({
        id: expect.any(String),
        name: 'Room A',
        type: 'ROOM',
        capacity: 8,
        isActive: true,
        timezone: 'Europe/Kyiv',
        workingHours: { start: '09:00', end: '18:00' },
        createdAt: expect.any(String),
        updatedAt: expect.any(String),
      });

      const audit = await prisma.auditLog.findMany({ where: { entityId: res.body.id } });
      expect(audit).toHaveLength(1);
      expect(audit[0]).toMatchObject({ actorId: adminId, action: 'resource.created', entity: 'resource' });
      expect(audit[0].payload).toMatchObject({ name: 'Room A', workingHours: { start: '09:00', end: '18:00' } });
    });

    it('keeps an explicit time zone', async () => {
      const res = await as(adminToken).post('/resources', validBody({ timezone: 'America/New_York' })).expect(201);
      expect(res.body.timezone).toBe('America/New_York');
    });

    it.each([
      ['end before start', { workingHours: { start: '18:00', end: '09:00' } }, 'workingHours.end'],
      ['end equal to start', { workingHours: { start: '09:00', end: '09:00' } }, 'workingHours.end'],
      ['off the 15-minute grid', { workingHours: { start: '09:10', end: '18:00' } }, 'workingHours.start'],
      ['24:00 (not a time of day)', { workingHours: { start: '09:00', end: '24:00' } }, 'workingHours.end'],
      ['missing working hours', { workingHours: undefined }, 'workingHours'],
      ['blank name', { name: '   ' }, 'name'],
      ['unknown type', { type: 'CAR' }, 'type'],
      ['zero capacity', { capacity: 0 }, 'capacity'],
      ['fractional capacity', { capacity: 1.5 }, 'capacity'],
      ['unknown time zone', { timezone: 'Mars/Olympus' }, 'timezone'],
      ['unexpected field', { isActive: false }, 'isActive'],
    ])('rejects %s → 400 VALIDATION_ERROR', async (_label, overrides, field) => {
      const res = await as(adminToken).post('/resources', validBody(overrides)).expect(400);
      expect(res.body.code).toBe('VALIDATION_ERROR');
      expect(res.body.details.map((d: { field: string }) => d.field)).toContain(field);
      expect(await prisma.resource.count()).toBe(0);
    });
  });

  describe('GET /resources/:id', () => {
    it('returns an active resource to any user', async () => {
      const r = await seedResource('Desk 1');
      const res = await as(userToken).get(`/resources/${r.id}`).expect(200);
      expect(res.body).toMatchObject({ id: r.id, name: 'Desk 1', workingHours: { start: '08:00', end: '20:00' } });
    });

    it('deactivated: 404 for a USER, 200 for an ADMIN', async () => {
      const r = await seedResource('Old desk', { isActive: false });
      await as(userToken).get(`/resources/${r.id}`).expect(404);
      expect((await as(adminToken).get(`/resources/${r.id}`).expect(200)).body.isActive).toBe(false);
    });

    it('unknown id → 404, malformed id → 400', async () => {
      const res = await as(userToken).get('/resources/7d0c4c1e-3b0a-4c39-9a52-0d0f6a3c2b11').expect(404);
      expect(res.body).toEqual({ code: 'NOT_FOUND', message: 'Resource not found' });
      expect((await as(userToken).get('/resources/not-a-uuid').expect(400)).body.code).toBe('BAD_REQUEST');
    });
  });

  describe('GET /resources (list)', () => {
    /** Follows nextCursor until the end; returns every page. */
    async function allPages(token: string, query: string) {
      const pages: { items: { id: string; name: string }[]; nextCursor: string | null }[] = [];
      let cursor: string | null = null;
      do {
        const qs: string = cursor ? `${query}&cursor=${encodeURIComponent(cursor)}` : query;
        const res = await as(token).get(`/resources?${qs}`).expect(200);
        pages.push(res.body);
        cursor = res.body.nextCursor;
      } while (cursor && pages.length < 50);
      return pages;
    }

    it('walks all pages in (name, id) order with no gaps or duplicates, even with equal names', async () => {
      // 6 resources share a name: only the id tie-breaker keeps pages stable.
      for (let i = 0; i < 6; i++) await seedResource('Desk');
      for (const name of ['Alpha', 'Beta', 'Gamma', 'Zeta', 'Ярема', 'Desk 2', 'desk 3']) await seedResource(name);
      await seedResource('Hidden', { isActive: false });

      const pages = await allPages(userToken, 'limit=4');
      expect(pages.map((p) => p.items.length)).toEqual([4, 4, 4, 1]);
      expect(pages.at(-1)!.nextCursor).toBeNull();

      const ids = pages.flatMap((p) => p.items.map((i) => i.id));
      const expected = await prisma.$queryRaw<{ id: string }[]>`
        SELECT id FROM resources WHERE is_active ORDER BY name, id`;
      expect(ids).toEqual(expected.map((r) => r.id));
      expect(new Set(ids).size).toBe(13);
    });

    it('a row inserted behind the cursor does not shift the next page', async () => {
      for (const name of ['B', 'C', 'D', 'E']) await seedResource(name);
      const first = await as(userToken).get('/resources?limit=2').expect(200);
      expect(first.body.items.map((i: { name: string }) => i.name)).toEqual(['B', 'C']);

      await seedResource('A'); // sorts before the cursor
      const second = await as(userToken)
        .get(`/resources?limit=2&cursor=${first.body.nextCursor}`)
        .expect(200);
      expect(second.body.items.map((i: { name: string }) => i.name)).toEqual(['D', 'E']);
    });

    it('filters by type and by case-insensitive substring (Cyrillic too)', async () => {
      await seedResource('Переговорна Дніпро');
      await seedResource('Переговорна Десна');
      await seedResource('Projector', { type: 'EQUIPMENT' });
      await seedResource('Desk by the window', { type: 'DESK' });

      const names = async (qs: string) =>
        (await as(userToken).get(`/resources?${qs}`).expect(200)).body.items.map((i: { name: string }) => i.name);

      expect(await names('type=EQUIPMENT')).toEqual(['Projector']);
      expect(await names(`q=${encodeURIComponent('дніпро')}`)).toEqual(['Переговорна Дніпро']);
      expect(await names(`q=${encodeURIComponent('ПЕРЕГОВОРНА')}`)).toHaveLength(2);
      expect(await names('q=WINDOW&type=DESK')).toEqual(['Desk by the window']);
      expect(await names('q=WINDOW&type=ROOM')).toEqual([]);
      expect(await names('q=%20%20')).toHaveLength(4); // blank q = no filter
    });

    it('LIKE wildcards in q are matched literally', async () => {
      await seedResource('Room 100%');
      await seedResource('Room 1000');
      await seedResource('Room_1');
      await seedResource('RoomX1');
      await seedResource('Back\\slash');

      const names = async (q: string) =>
        (await as(userToken).get(`/resources?q=${encodeURIComponent(q)}`).expect(200)).body.items.map(
          (i: { name: string }) => i.name,
        );
      expect(await names('%')).toEqual(['Room 100%']);
      expect(await names('_')).toEqual(['Room_1']);
      expect(await names('\\')).toEqual(['Back\\slash']);
    });

    it('inactive resources: hidden from users; includeInactive is admin-only', async () => {
      await seedResource('Active');
      await seedResource('Inactive', { isActive: false });

      const userList = await as(userToken).get('/resources').expect(200);
      expect(userList.body.items.map((i: { name: string }) => i.name)).toEqual(['Active']);

      const forbidden = await as(userToken).get('/resources?includeInactive=true').expect(403);
      expect(forbidden.body.code).toBe('FORBIDDEN');

      const adminDefault = await as(adminToken).get('/resources').expect(200);
      expect(adminDefault.body.items).toHaveLength(1);
      const adminAll = await as(adminToken).get('/resources?includeInactive=true').expect(200);
      expect(adminAll.body.items.map((i: { name: string }) => i.name)).toEqual(['Active', 'Inactive']);
    });

    it.each([
      ['tampered cursor', 'cursor=bm90LWpzb24', 'INVALID_CURSOR'],
      ['limit 0', 'limit=0', 'VALIDATION_ERROR'],
      ['limit 101', 'limit=101', 'VALIDATION_ERROR'],
      ['unknown type', 'type=CAR', 'VALIDATION_ERROR'],
      ['includeInactive=yes', 'includeInactive=yes', 'VALIDATION_ERROR'],
      ['unknown parameter', 'sort=name', 'VALIDATION_ERROR'],
    ])('%s → 400 %s', async (_label, qs, code) => {
      expect((await as(userToken).get(`/resources?${qs}`).expect(400)).body.code).toBe(code);
    });
  });

  describe('PATCH /resources/:id', () => {
    it('updates the given fields only; working hours are replaced as a whole', async () => {
      const r = await seedResource('Room', { capacity: 4 });
      const res = await as(adminToken)
        .patch(`/resources/${r.id}`, { capacity: 10, workingHours: { start: '07:30', end: '22:45' } })
        .expect(200);
      expect(res.body).toMatchObject({ name: 'Room', capacity: 10, workingHours: { start: '07:30', end: '22:45' } });

      const audit = await prisma.auditLog.findFirstOrThrow({ where: { entityId: r.id } });
      expect(audit).toMatchObject({ action: 'resource.updated', actorId: adminId });
      expect(audit.payload).toEqual({ changes: { capacity: 10, workingHours: { start: '07:30', end: '22:45' } } });
    });

    it('rejects partial working hours and unknown ids', async () => {
      const r = await seedResource('Room');
      const res = await as(adminToken).patch(`/resources/${r.id}`, { workingHours: { start: '10:00' } }).expect(400);
      expect(res.body.details.map((d: { field: string }) => d.field)).toContain('workingHours.end');
      await as(adminToken).patch('/resources/7d0c4c1e-3b0a-4c39-9a52-0d0f6a3c2b11', { name: 'x' }).expect(404);
    });
  });

  describe('deactivation', () => {
    /** Now rounded down to the 15-minute grid the bookings CHECK requires. */
    const gridNow = () => new Date(Math.floor(Date.now() / (15 * MIN)) * 15 * MIN);

    async function bookingFixture() {
      const room = await seedResource('Room');
      const other = await seedResource('Other room');
      const base = gridNow().getTime();
      const day = 24 * 60 * MIN;
      const mk = (resourceId: string, startOffset: number, minutes: number, extra: object = {}) =>
        prisma.booking.create({
          data: {
            resourceId,
            userId,
            title: 't',
            startAt: new Date(base + startOffset),
            endAt: new Date(base + startOffset + minutes * MIN),
            ...extra,
          },
        });
      return {
        room,
        other,
        past: await mk(room.id, -2 * 60 * MIN, 60),
        inProgress: await mk(room.id, -15 * MIN, 120),
        future1: await mk(room.id, day, 60),
        future2: await mk(room.id, 2 * day, 30, { userId: adminId }),
        alreadyCancelled: await mk(room.id, 3 * day, 60, {
          status: 'CANCELLED',
          cancelledAt: new Date(),
          cancelledBy: userId,
        }),
        otherResource: await mk(other.id, day, 60),
      };
    }

    const statusOf = async (id: string) => (await prisma.booking.findUniqueOrThrow({ where: { id } })).status;

    it('cancels only not-yet-started ACTIVE bookings of that resource, and audits it', async () => {
      const f = await bookingFixture();

      const res = await as(adminToken).patch(`/resources/${f.room.id}`, { isActive: false }).expect(200);
      expect(res.body.isActive).toBe(false);

      for (const b of [f.future1, f.future2]) {
        const row = await prisma.booking.findUniqueOrThrow({ where: { id: b.id } });
        expect(row.status).toBe('CANCELLED');
        expect(row.cancelledBy).toBe(adminId);
        expect(row.cancelledAt).not.toBeNull();
      }
      expect(await statusOf(f.past.id)).toBe('ACTIVE');
      expect(await statusOf(f.inProgress.id)).toBe('ACTIVE');
      expect(await statusOf(f.otherResource.id)).toBe('ACTIVE');
      // Not cancelled twice: keeps its original canceller
      const cancelledBefore = await prisma.booking.findUniqueOrThrow({ where: { id: f.alreadyCancelled.id } });
      expect(cancelledBefore.cancelledBy).toBe(userId);

      const audit = await prisma.auditLog.findMany({ orderBy: { action: 'asc' } });
      expect(audit.map((a) => a.action).sort()).toEqual(['booking.cancelled', 'booking.cancelled', 'resource.deactivated']);
      const deactivated = audit.find((a) => a.action === 'resource.deactivated')!;
      expect(deactivated).toMatchObject({ actorId: adminId, entityId: f.room.id });
      expect((deactivated.payload as { cancelledBookingIds: string[] }).cancelledBookingIds.sort()).toEqual(
        [f.future1.id, f.future2.id].sort(),
      );
      expect(audit.filter((a) => a.action === 'booking.cancelled').map((a) => a.entityId).sort()).toEqual(
        [f.future1.id, f.future2.id].sort(),
      );
    });

    it('deactivating an already inactive resource cancels nothing more', async () => {
      const f = await bookingFixture();
      await as(adminToken).patch(`/resources/${f.room.id}`, { isActive: false }).expect(200);
      await prisma.auditLog.deleteMany();

      await as(adminToken).patch(`/resources/${f.room.id}`, { isActive: false }).expect(200);
      expect(await prisma.auditLog.count()).toBe(0);
    });

    it('reactivation does not restore cancelled bookings and is audited', async () => {
      const f = await bookingFixture();
      await as(adminToken).patch(`/resources/${f.room.id}`, { isActive: false }).expect(200);
      await as(adminToken).patch(`/resources/${f.room.id}`, { isActive: true }).expect(200);

      expect(await statusOf(f.future1.id)).toBe('CANCELLED');
      expect(await prisma.auditLog.count({ where: { action: 'resource.activated' } })).toBe(1);
      expect((await as(userToken).get(`/resources/${f.room.id}`).expect(200)).body.isActive).toBe(true);
    });

    it('is atomic: a failure mid-transaction leaves the resource and its bookings untouched', async () => {
      const f = await bookingFixture();
      // Make the audit insert (the last statement of the transaction) fail.
      await prisma.$executeRawUnsafe(`
        CREATE FUNCTION test_fail_audit() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN RAISE EXCEPTION 'simulated failure'; END $$`);
      await prisma.$executeRawUnsafe(
        'CREATE TRIGGER test_fail_audit BEFORE INSERT ON audit_logs FOR EACH ROW EXECUTE FUNCTION test_fail_audit()',
      );
      try {
        const res = await as(adminToken).patch(`/resources/${f.room.id}`, { isActive: false }).expect(500);
        expect(res.body.code).toBe('INTERNAL_ERROR');
      } finally {
        await prisma.$executeRawUnsafe('DROP TRIGGER test_fail_audit ON audit_logs');
        await prisma.$executeRawUnsafe('DROP FUNCTION test_fail_audit()');
      }

      expect((await prisma.resource.findUniqueOrThrow({ where: { id: f.room.id } })).isActive).toBe(true);
      expect(await statusOf(f.future1.id)).toBe('ACTIVE');
      expect(await statusOf(f.future2.id)).toBe('ACTIVE');
      expect(await prisma.auditLog.count()).toBe(0);
    });
  });
});
