import { Body, Controller, INestApplication, Post } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { Public } from '../src/common/auth/public.decorator';
import { extractDbError, SqlState } from '../src/prisma/db-error.mapper';
import { PrismaService } from '../src/prisma/prisma.service';
import { configureApp } from '../src/setup-app';
import { resetDb, time } from './utils/db';

/**
 * Test-only endpoints that write straight to the database, so the HTTP error path
 * (Postgres → Prisma → dbErrorMapper → AllExceptionsFilter) is exercised before the real
 * booking endpoints exist. No DTO validation on purpose: the database must be the guard.
 */
@Public()
@Controller('__test')
class RawWriteController {
  constructor(private readonly prisma: PrismaService) {}

  @Post('users')
  createUser(@Body() body: { email: string }) {
    return this.prisma.user.create({ data: { email: body.email, passwordHash: 'x' } });
  }

  @Post('bookings')
  createBooking(
    @Body() body: { resourceId: string; userId: string; startAt: string; endAt: string },
  ) {
    return this.prisma.booking.create({
      data: { ...body, startAt: new Date(body.startAt), endAt: new Date(body.endAt), title: 't' },
    });
  }
}

describe('Database integrity on real PostgreSQL (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let userId: string;
  let roomId: string;
  let deskId: string;

  const at = (hhmm: string) => `2027-01-10T${hhmm}:00.000Z`;
  const booking = (start: string, end: string, resourceId = roomId) => ({
    resourceId,
    userId,
    startAt: new Date(at(start)),
    endAt: new Date(at(end)),
    title: 't',
  });
  const sqlStateOf = async (promise: Promise<unknown>) => {
    try {
      await promise;
      return 'OK';
    } catch (error) {
      return extractDbError(error)?.sqlState ?? `unexpected: ${String(error)}`;
    }
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
      controllers: [RawWriteController],
    }).compile();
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
    userId = (await prisma.user.create({ data: { email: 'u@x.com', passwordHash: 'x' } })).id;
    const resource = (name: string) =>
      prisma.resource.create({
        data: { name, type: 'ROOM', capacity: 4, workStart: time('08:00'), workEnd: time('20:00') },
      });
    roomId = (await resource('Room')).id;
    deskId = (await resource('Desk')).id;
  });

  describe('exclusion constraint bookings_no_overlap', () => {
    it('rejects an overlapping ACTIVE booking of the same resource (23P01)', async () => {
      await prisma.booking.create({ data: booking('10:00', '11:00') });
      expect(await sqlStateOf(prisma.booking.create({ data: booking('10:30', '11:30') }))).toBe(
        SqlState.EXCLUSION_VIOLATION,
      );
      expect(await sqlStateOf(prisma.booking.create({ data: booking('09:00', '12:00') }))).toBe(
        SqlState.EXCLUSION_VIOLATION,
      );
    });

    it('accepts back-to-back bookings: 10:00–11:00 and 11:00–12:00 do not overlap', async () => {
      await prisma.booking.create({ data: booking('10:00', '11:00') });
      expect(await sqlStateOf(prisma.booking.create({ data: booking('11:00', '12:00') }))).toBe('OK');
      expect(await sqlStateOf(prisma.booking.create({ data: booking('09:00', '10:00') }))).toBe('OK');
    });

    it('accepts the same time on a different resource', async () => {
      await prisma.booking.create({ data: booking('10:00', '11:00') });
      expect(
        await sqlStateOf(prisma.booking.create({ data: booking('10:00', '11:00', deskId) })),
      ).toBe('OK');
    });

    it('ignores CANCELLED bookings', async () => {
      const first = await prisma.booking.create({ data: booking('10:00', '11:00') });
      await prisma.booking.update({
        where: { id: first.id },
        data: { status: 'CANCELLED', cancelledAt: new Date() },
      });
      expect(await sqlStateOf(prisma.booking.create({ data: booking('10:00', '11:00') }))).toBe('OK');
    });

    it('rejects re-activating a cancelled booking whose slot was taken meanwhile', async () => {
      const first = await prisma.booking.create({ data: booking('10:00', '11:00') });
      await prisma.booking.update({
        where: { id: first.id },
        data: { status: 'CANCELLED', cancelledAt: new Date() },
      });
      await prisma.booking.create({ data: booking('10:00', '11:00') });
      expect(
        await sqlStateOf(
          prisma.booking.update({
            where: { id: first.id },
            data: { status: 'ACTIVE', cancelledAt: null },
          }),
        ),
      ).toBe(SqlState.EXCLUSION_VIOLATION);
    });

    it('lets a booking move within its own slot (UPDATE does not conflict with itself)', async () => {
      const b = await prisma.booking.create({ data: booking('10:00', '11:00') });
      expect(
        await sqlStateOf(
          prisma.booking.update({
            where: { id: b.id },
            data: { startAt: new Date(at('10:30')), endAt: new Date(at('11:30')) },
          }),
        ),
      ).toBe('OK');
    });

    it('20 parallel inserts into one slot: exactly one wins', async () => {
      const results = await Promise.allSettled(
        Array.from({ length: 20 }, () => prisma.booking.create({ data: booking('14:00', '15:00') })),
      );
      const fulfilled = results.filter((r) => r.status === 'fulfilled');
      const rejected = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(19);
      expect(new Set(rejected.map((r) => extractDbError(r.reason)?.sqlState))).toEqual(
        new Set([SqlState.EXCLUSION_VIOLATION]),
      );
      expect(await prisma.booking.count({ where: { status: 'ACTIVE' } })).toBe(1);
    });
  });

  describe('CHECK constraints', () => {
    it.each([
      ['end before start', '11:00', '10:00', 'bookings_end_after_start'],
      ['shorter than 15 minutes', '10:00', '10:10', 'bookings_duration'],
      ['longer than 4 hours', '10:00', '14:15', 'bookings_duration'],
      ['not aligned to 15 minutes', '10:05', '11:05', 'bookings_quarter_aligned'],
    ])('rejects a booking %s', async (_label, start, end, constraint) => {
      try {
        await prisma.booking.create({ data: booking(start, end) });
        throw new Error('expected a CHECK violation');
      } catch (error) {
        const info = extractDbError(error);
        expect(info?.sqlState).toBe(SqlState.CHECK_VIOLATION);
        // end_at > start_at fails first for a reversed interval; the others name their own rule.
        if (constraint !== 'bookings_end_after_start') expect(info?.constraint).toBe(constraint);
      }
    });

    it('accepts exactly 15 minutes and exactly 4 hours', async () => {
      expect(await sqlStateOf(prisma.booking.create({ data: booking('08:00', '08:15') }))).toBe('OK');
      expect(await sqlStateOf(prisma.booking.create({ data: booking('09:00', '13:00') }))).toBe('OK');
    });

    it('rejects CANCELLED without cancelled_at', async () => {
      const b = await prisma.booking.create({ data: booking('10:00', '11:00') });
      expect(
        await sqlStateOf(prisma.booking.update({ where: { id: b.id }, data: { status: 'CANCELLED' } })),
      ).toBe(SqlState.CHECK_VIOLATION);
    });

    it.each([
      ['capacity 0', { capacity: 0 }],
      ['work_end before work_start', { workStart: time('20:00'), workEnd: time('08:00') }],
      ['work hours not on a quarter', { workStart: time('08:10') }],
    ])('rejects a resource with %s', async (_label, override) => {
      const data = {
        name: 'Bad',
        type: 'DESK' as const,
        capacity: 1,
        workStart: time('08:00'),
        workEnd: time('20:00'),
        ...override,
      };
      expect(await sqlStateOf(prisma.resource.create({ data }))).toBe(SqlState.CHECK_VIOLATION);
    });
  });

  describe('unique e-mail (citext)', () => {
    it('treats e-mails case-insensitively', async () => {
      expect(
        await sqlStateOf(prisma.user.create({ data: { email: 'U@X.COM', passwordHash: 'x' } })),
      ).toBe(SqlState.UNIQUE_VIOLATION);
    });
  });

  describe('HTTP: constraint violations become 409, never 500', () => {
    const http = () => request(app.getHttpServer());
    const body = (start: string, end: string) => ({
      resourceId: roomId,
      userId,
      startAt: at(start),
      endAt: at(end),
    });

    it('overlap → 409 BOOKING_OVERLAP', async () => {
      await http().post('/api/__test/bookings').send(body('10:00', '11:00')).expect(201);
      const res = await http().post('/api/__test/bookings').send(body('10:30', '11:30')).expect(409);
      expect(res.body).toEqual({ code: 'BOOKING_OVERLAP', message: expect.any(String) });
    });

    it('duplicate e-mail → 409 EMAIL_TAKEN', async () => {
      const res = await http().post('/api/__test/users').send({ email: 'U@x.com' }).expect(409);
      expect(res.body).toEqual({ code: 'EMAIL_TAKEN', message: expect.any(String) });
    });

    it('CHECK violation → 409 CONSTRAINT_VIOLATION naming the constraint', async () => {
      const res = await http().post('/api/__test/bookings').send(body('10:00', '10:10')).expect(409);
      expect(res.body).toEqual({
        code: 'CONSTRAINT_VIOLATION',
        message: expect.any(String),
        details: { constraint: 'bookings_duration', sqlState: '23514' },
      });
    });

    it('foreign key violation → 409 CONSTRAINT_VIOLATION', async () => {
      const res = await http()
        .post('/api/__test/bookings')
        .send({ ...body('10:00', '11:00'), userId: '00000000-0000-0000-0000-000000000000' })
        .expect(409);
      expect(res.body).toMatchObject({
        code: 'CONSTRAINT_VIOLATION',
        details: { constraint: 'bookings_user_id_fkey', sqlState: '23503' },
      });
    });
  });
});
