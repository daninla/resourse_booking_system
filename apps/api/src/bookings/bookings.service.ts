import { HttpStatus, Injectable } from '@nestjs/common';
import { z } from 'zod';
import { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../common/auth/auth-user';
import { AppException } from '../common/errors/app.exception';
import { ErrorCode } from '../common/errors/error-codes';
import { decodeCursor, toPage } from '../common/pagination/cursor';
import { dateToTimeOfDay } from '../common/time/time-of-day';
import { bookingEvent, BookingEventsService } from '../events/booking-events.service';
import type { Booking, Prisma } from '../generated/prisma/client';
import { IdempotencyService } from '../idempotency/idempotency.service';
import { PrismaService } from '../prisma/prisma.service';
import { BookingPolicy } from './booking.policy';
import {
  activeLimitReached,
  assertValidInterval,
  assertWithinWorkingHours,
  MAX_ACTIVE_BOOKINGS_PER_USER,
  MAX_BOOKING_MINUTES,
} from './booking-rules';
import { BookingDto, BookingPageDto } from './dto/booking.dto';
import { CreateBookingDto } from './dto/create-booking.dto';
import { ListAllBookingsQuery, ListMyBookingsQuery } from './dto/list-bookings.query';
import { RescheduleBookingDto } from './dto/reschedule-booking.dto';

interface LockedResource {
  is_active: boolean;
  timezone: string;
  work_start: Date;
  work_end: Date;
}

/** Keyset position in (startAt, id) order. */
const bookingCursor = z.object({ startAt: z.iso.datetime(), id: z.uuid() });

const RESOURCE_SUMMARY = { select: { id: true, name: true, type: true, timezone: true } } as const;

/**
 * Lock order, the same in every write path, so they cannot deadlock:
 *   per-user advisory lock (create only) → resource row (FOR SHARE / FOR UPDATE) → booking rows.
 */
@Injectable()
export class BookingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly idempotency: IdempotencyService,
    private readonly policy: BookingPolicy,
    private readonly events: BookingEventsService,
  ) {}

  /**
   * Creates a booking. Who guarantees what:
   * - overlaps: the `bookings_no_overlap` exclusion constraint (→ 409 BOOKING_OVERLAP). No
   *   "is the slot free?" pre-check: under concurrency it would pass for every request.
   * - the per-user limit: counted under a per-user advisory lock, so two parallel requests of the
   *   same user cannot both see "2 active" and both insert. Other users are not blocked.
   * - inactive resource: the resource row is locked FOR SHARE, which waits for (and is waited on
   *   by) deactivation's FOR UPDATE: a booking cannot slip in while the resource is deactivated.
   */
  async create(
    dto: CreateBookingDto,
    actor: AuthUser,
    opts: { idempotencyClaimId?: string } = {},
  ): Promise<Booking> {
    const startAt = new Date(dto.startAt);
    const endAt = new Date(dto.endAt);
    assertValidInterval(startAt, endAt, new Date());

    const booking = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`booking-limit:${actor.id}`}, 0))`;
      await this.lockBookableResource(tx, dto.resourceId, startAt, endAt);

      const active = await tx.booking.count({
        where: { userId: actor.id, status: 'ACTIVE', endAt: { gt: new Date() } },
      });
      if (active >= MAX_ACTIVE_BOOKINGS_PER_USER) throw activeLimitReached();

      const created = await tx.booking.create({
        data: { resourceId: dto.resourceId, userId: actor.id, startAt, endAt, title: dto.title },
      });
      await this.audit.record(tx, {
        actorId: actor.id,
        action: 'booking.created',
        entity: 'booking',
        entityId: created.id,
        payload: { resourceId: created.resourceId, startAt: dto.startAt, endAt: dto.endAt, title: dto.title },
      });
      // Same transaction: a retry can never see "no stored response" for a committed booking.
      if (opts.idempotencyClaimId) {
        await this.idempotency.complete(tx, opts.idempotencyClaimId, 201, BookingDto.from(created));
      }
      return created;
    });
    this.events.publish(bookingEvent('created', booking));
    return booking;
  }

  /**
   * Rule 6: the author until 15 minutes before the start, an admin at any time.
   * Cancelling changes the status; the row stays (history, audit, utilization report).
   */
  async cancel(id: string, actor: AuthUser): Promise<Booking> {
    const booking = await this.prisma.$transaction(async (tx) => {
      const current = await this.lockBooking(tx, id);
      this.policy.assertCanCancel(actor, current, new Date());
      assertActive(current);

      const cancelled = await tx.booking.update({
        where: { id },
        data: { status: 'CANCELLED', cancelledAt: new Date(), cancelledBy: actor.id },
      });
      await this.audit.record(tx, {
        actorId: actor.id,
        action: 'booking.cancelled',
        entity: 'booking',
        entityId: id,
        payload: { reason: actor.id === current.userId ? 'AUTHOR' : 'ADMIN', resourceId: current.resourceId },
      });
      return cancelled;
    });
    this.events.publish(bookingEvent('cancelled', booking));
    return booking;
  }

  /**
   * Rule 8: moving a booking is one UPDATE of the same row, so there is never a moment with
   * both or neither interval booked, and the exclusion constraint ignores the row's own old
   * interval. All creation rules apply to the new interval, except the per-user limit (the
   * number of bookings does not change).
   */
  async reschedule(id: string, dto: RescheduleBookingDto, actor: AuthUser): Promise<Booking> {
    const startAt = new Date(dto.startAt);
    const endAt = new Date(dto.endAt);
    const now = new Date();
    assertValidInterval(startAt, endAt, now);

    const { previous, updated } = await this.prisma.$transaction(async (tx) => {
      // Resource first (lock order), so read which one it is without locking the booking yet.
      const peek = await tx.booking.findUnique({ where: { id }, select: { resourceId: true } });
      if (!peek) throw notFound();
      // Only the target resource is locked: if the booking leaves a resource that is being
      // deactivated, the booking row lock below orders the two transactions.
      const resourceId = dto.resourceId ?? peek.resourceId;
      await this.lockBookableResource(tx, resourceId, startAt, endAt);

      const current = await this.lockBooking(tx, id);
      this.policy.assertCanReschedule(actor, current);
      assertActive(current);
      if (current.startAt <= now) {
        throw new AppException(
          ErrorCode.BOOKING_ALREADY_STARTED,
          'A booking that has already started cannot be rescheduled',
          HttpStatus.UNPROCESSABLE_ENTITY,
        );
      }

      const moved = await tx.booking.update({
        where: { id },
        data: { resourceId, startAt, endAt, ...(dto.title !== undefined && { title: dto.title }) },
      });
      await this.audit.record(tx, {
        actorId: actor.id,
        action: 'booking.rescheduled',
        entity: 'booking',
        entityId: id,
        payload: {
          from: { resourceId: current.resourceId, startAt: current.startAt.toISOString(), endAt: current.endAt.toISOString() },
          to: { resourceId: moved.resourceId, startAt: moved.startAt.toISOString(), endAt: moved.endAt.toISOString() },
        },
      });
      return { previous: current, updated: moved };
    });
    this.events.publish(bookingEvent('rescheduled', updated, previous));
    return updated;
  }

  /** Own bookings, or any for an admin; others' bookings are reported as not found. */
  async getVisible(id: string, actor: AuthUser): Promise<BookingDto> {
    const booking = await this.prisma.booking.findUnique({ where: { id }, include: { resource: RESOURCE_SUMMARY } });
    if (!booking || (booking.userId !== actor.id && actor.role !== 'ADMIN')) throw notFound();
    return BookingDto.from(booking);
  }

  /**
   * The caller's bookings. upcoming = not ended yet, soonest first; past = ended, latest first.
   * Keyset pagination on (startAt, id) in the scope's direction; served by (user_id, start_at, id).
   */
  async listMine(query: ListMyBookingsQuery, actor: AuthUser): Promise<BookingPageDto> {
    const now = new Date();
    const desc = query.scope === 'past';
    const after = query.cursor ? decodeCursor(query.cursor, bookingCursor) : undefined;

    const where: Prisma.BookingWhereInput[] = [
      { userId: actor.id },
      // `startAt >= now - max duration` is implied by `endAt > now`; spelled out, it lets the
      // (user_id, start_at, id) index skip the whole history instead of filtering it.
      desc ? { endAt: { lte: now } } : { endAt: { gt: now }, startAt: { gte: minusMaxDuration(now) } },
    ];
    if (query.status) where.push({ status: query.status });
    if (after) where.push(keysetAfter(after, desc));

    const rows = await this.prisma.booking.findMany({
      where: { AND: where },
      include: { resource: RESOURCE_SUMMARY },
      orderBy: desc ? [{ startAt: 'desc' }, { id: 'desc' }] : [{ startAt: 'asc' }, { id: 'asc' }],
      take: query.limit + 1,
    });
    return toPage(rows, query.limit, cursorOf, BookingDto.from);
  }

  /** Admin: all bookings with filters, by start time; served by (start_at, id) / (resource_id, start_at, id). */
  async listAll(query: ListAllBookingsQuery): Promise<BookingPageDto> {
    const after = query.cursor ? decodeCursor(query.cursor, bookingCursor) : undefined;
    const where: Prisma.BookingWhereInput[] = [];
    if (query.resourceId) where.push({ resourceId: query.resourceId });
    if (query.userId) where.push({ userId: query.userId });
    if (query.status) where.push({ status: query.status });
    if (query.from) {
      const from = new Date(query.from);
      where.push({ endAt: { gt: from }, startAt: { gte: minusMaxDuration(from) } }); // same index trick as listMine
    }
    if (query.to) where.push({ startAt: { lt: new Date(query.to) } });
    if (after) where.push(keysetAfter(after, false));

    const rows = await this.prisma.booking.findMany({
      where: { AND: where },
      include: { resource: RESOURCE_SUMMARY, user: { select: { id: true, email: true } } },
      orderBy: [{ startAt: 'asc' }, { id: 'asc' }],
      take: query.limit + 1,
    });
    return toPage(rows, query.limit, cursorOf, BookingDto.from);
  }

  /** Locks the resource FOR SHARE and checks it can take the interval (active, working hours). */
  private async lockBookableResource(
    tx: Prisma.TransactionClient,
    resourceId: string,
    startAt: Date,
    endAt: Date,
  ): Promise<void> {
    const [resource] = await tx.$queryRaw<LockedResource[]>`
      SELECT is_active, timezone, work_start, work_end
        FROM resources WHERE id = ${resourceId}::uuid FOR SHARE`;
    if (!resource) {
      throw new AppException(ErrorCode.NOT_FOUND, 'Resource not found', HttpStatus.NOT_FOUND);
    }
    if (!resource.is_active) {
      throw new AppException(ErrorCode.RESOURCE_INACTIVE, 'The resource is deactivated', HttpStatus.CONFLICT);
    }
    assertWithinWorkingHours(startAt, endAt, {
      timezone: resource.timezone,
      workStart: dateToTimeOfDay(resource.work_start),
      workEnd: dateToTimeOfDay(resource.work_end),
    });
  }

  /** Locks the booking row for the rest of the transaction and returns its current state. */
  private async lockBooking(tx: Prisma.TransactionClient, id: string): Promise<Booking> {
    await tx.$queryRaw`SELECT id FROM bookings WHERE id = ${id}::uuid FOR UPDATE`;
    const booking = await tx.booking.findUnique({ where: { id } });
    if (!booking) throw notFound();
    return booking;
  }
}

function assertActive(booking: Booking): void {
  if (booking.status !== 'ACTIVE') {
    throw new AppException(ErrorCode.BOOKING_NOT_ACTIVE, 'The booking is already cancelled', HttpStatus.CONFLICT);
  }
}

function notFound(): AppException {
  return new AppException(ErrorCode.NOT_FOUND, 'Booking not found', HttpStatus.NOT_FOUND);
}

function cursorOf(b: Booking): Record<string, string> {
  return { startAt: b.startAt.toISOString(), id: b.id };
}

/** (startAt, id) strictly after the cursor in ascending order, or strictly before it in descending. */
/** No booking is longer than this, so `endAt > t` implies `startAt > t - MAX_BOOKING_MINUTES`. */
function minusMaxDuration(t: Date): Date {
  return new Date(t.getTime() - MAX_BOOKING_MINUTES * 60_000);
}

function keysetAfter(c: { startAt: string; id: string }, desc: boolean): Prisma.BookingWhereInput {
  const at = new Date(c.startAt);
  return desc
    ? { OR: [{ startAt: { lt: at } }, { startAt: at, id: { lt: c.id } }] }
    : { OR: [{ startAt: { gt: at } }, { startAt: at, id: { gt: c.id } }] };
}
