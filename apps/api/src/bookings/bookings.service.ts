import { HttpStatus, Injectable } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../common/auth/auth-user';
import { AppException } from '../common/errors/app.exception';
import { ErrorCode } from '../common/errors/error-codes';
import { dateToTimeOfDay } from '../common/time/time-of-day';
import type { Booking } from '../generated/prisma/client';
import { IdempotencyService } from '../idempotency/idempotency.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  activeLimitReached,
  assertValidInterval,
  assertWithinWorkingHours,
  MAX_ACTIVE_BOOKINGS_PER_USER,
} from './booking-rules';
import { BookingDto } from './dto/booking.dto';
import { CreateBookingDto } from './dto/create-booking.dto';

interface LockedResource {
  is_active: boolean;
  timezone: string;
  work_start: Date;
  work_end: Date;
}

@Injectable()
export class BookingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly idempotency: IdempotencyService,
  ) {}

  /**
   * Creates a booking. Who guarantees what:
   * - overlaps: the `bookings_no_overlap` exclusion constraint (→ 409 BOOKING_OVERLAP). No
   *   "is the slot free?" pre-check: under concurrency it would pass for every request.
   * - the per-user limit: counted under a per-user advisory lock, so two parallel requests of the
   *   same user cannot both see "2 active" and both insert. Other users are not blocked.
   * - inactive resource: the resource row is locked FOR SHARE, which waits for (and is waited on
   *   by) deactivation's FOR UPDATE: a booking cannot slip in while the resource is deactivated.
   * Lock order (user advisory lock → resource row) is the same everywhere, so no deadlocks.
   */
  async create(
    dto: CreateBookingDto,
    actor: AuthUser,
    opts: { idempotencyClaimId?: string } = {},
  ): Promise<Booking> {
    const startAt = new Date(dto.startAt);
    const endAt = new Date(dto.endAt);
    assertValidInterval(startAt, endAt, new Date());

    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`booking-limit:${actor.id}`}, 0))`;

      const [resource] = await tx.$queryRaw<LockedResource[]>`
        SELECT is_active, timezone, work_start, work_end
          FROM resources WHERE id = ${dto.resourceId}::uuid FOR SHARE`;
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

      const active = await tx.booking.count({
        where: { userId: actor.id, status: 'ACTIVE', endAt: { gt: new Date() } },
      });
      if (active >= MAX_ACTIVE_BOOKINGS_PER_USER) throw activeLimitReached();

      const booking = await tx.booking.create({
        data: { resourceId: dto.resourceId, userId: actor.id, startAt, endAt, title: dto.title },
      });
      await this.audit.record(tx, {
        actorId: actor.id,
        action: 'booking.created',
        entity: 'booking',
        entityId: booking.id,
        payload: { resourceId: booking.resourceId, startAt: dto.startAt, endAt: dto.endAt, title: dto.title },
      });
      // Same transaction: a retry can never see "no stored response" for a committed booking.
      if (opts.idempotencyClaimId) {
        await this.idempotency.complete(tx, opts.idempotencyClaimId, 201, BookingDto.from(booking));
      }
      return booking;
    });
  }
}
