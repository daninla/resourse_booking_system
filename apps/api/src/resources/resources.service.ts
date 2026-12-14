import { HttpStatus, Injectable } from '@nestjs/common';
import { z } from 'zod';
import { AuditEntry, AuditService } from '../audit/audit.service';
import type { AuthUser } from '../common/auth/auth-user';
import { AppException } from '../common/errors/app.exception';
import { ErrorCode } from '../common/errors/error-codes';
import { decodeCursor, toPage } from '../common/pagination/cursor';
import { dateToTimeOfDay, timeOfDayToDate } from '../common/time/time-of-day';
import { SLOT_MINUTES } from '../bookings/booking-rules';
import { workingDayBounds } from '../common/time/zoned-time';
import { BookedInterval, buildSlots } from './availability';
import { AvailabilityDto } from './dto/availability.dto';
import type { Prisma, Resource } from '../generated/prisma/client';
import { bookingEvent, BookingEventsService } from '../events/booking-events.service';
import { PrismaService } from '../prisma/prisma.service';
import { CreateResourceDto } from './dto/create-resource.dto';
import { ListResourcesQuery } from './dto/list-resources.query';
import { ResourceDto, ResourcePageDto } from './dto/resource.dto';
import { UpdateResourceDto } from './dto/update-resource.dto';

/** Keyset position in the (name, id) order. */
const resourceCursor = z.object({ name: z.string().max(100), id: z.uuid() });

export interface DeactivationResult {
  resource: Resource;
  /** Bookings cancelled because the resource was deactivated (empty for any other update). */
  cancelledBookings: { id: string; userId: string; startAt: Date; endAt: Date }[];
}

@Injectable()
export class ResourcesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly events: BookingEventsService,
  ) {}

  async list(query: ListResourcesQuery, actor: AuthUser): Promise<ResourcePageDto> {
    if (query.includeInactive && actor.role !== 'ADMIN') {
      throw new AppException(
        ErrorCode.FORBIDDEN,
        'includeInactive requires role: ADMIN',
        HttpStatus.FORBIDDEN,
      );
    }
    const after = query.cursor ? decodeCursor(query.cursor, resourceCursor) : undefined;

    const where: Prisma.ResourceWhereInput[] = [];
    if (!query.includeInactive) where.push({ isActive: true });
    if (query.type) where.push({ type: query.type });
    // ILIKE '%q%', served by the pg_trgm GIN index on name
    if (query.q) where.push({ name: { contains: escapeLike(query.q), mode: 'insensitive' } });
    // (name, id) > (after.name, after.id): strictly after the last row of the previous page
    if (after) {
      where.push({ OR: [{ name: { gt: after.name } }, { name: after.name, id: { gt: after.id } }] });
    }

    const rows = await this.prisma.resource.findMany({
      where: { AND: where },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      take: query.limit + 1,
    });
    return toPage(rows, query.limit, (r) => ({ name: r.name, id: r.id }), ResourceDto.from);
  }

  /** Deactivated resources are visible to admins only; for everyone else they do not exist. */
  async getVisible(id: string, actor: AuthUser): Promise<Resource> {
    const resource = await this.prisma.resource.findUnique({ where: { id } });
    if (!resource || (!resource.isActive && actor.role !== 'ADMIN')) throw notFound();
    return resource;
  }

  /**
   * Every 15-minute slot of the resource's working day `date` (in the resource time zone).
   * Overlapping bookings are found with the same `tstzrange &&` test the exclusion constraint
   * uses, so the query is served by its partial GiST index.
   */
  async availability(id: string, date: string, actor: AuthUser): Promise<AvailabilityDto> {
    const resource = await this.getVisible(id, actor);
    const workingHours = { start: dateToTimeOfDay(resource.workStart), end: dateToTimeOfDay(resource.workEnd) };
    const day = workingDayBounds(date, workingHours.start, workingHours.end, resource.timezone);

    const bookings = await this.prisma.$queryRaw<BookedInterval[]>`
      SELECT id, user_id AS "userId", start_at AS "startAt", end_at AS "endAt"
        FROM bookings
       WHERE resource_id = ${id}::uuid
         AND status = 'ACTIVE'
         AND tstzrange(start_at, end_at, '[)') && tstzrange(${day.start}::timestamptz, ${day.end}::timestamptz, '[)')
       ORDER BY start_at`;

    return {
      resourceId: id,
      date,
      timezone: resource.timezone,
      workingHours,
      slotMinutes: SLOT_MINUTES,
      slots: buildSlots({
        date,
        workStart: workingHours.start,
        workEnd: workingHours.end,
        timeZone: resource.timezone,
        bookings,
        now: new Date(),
        viewerId: actor.id,
      }),
    };
  }

  async create(dto: CreateResourceDto, actor: AuthUser): Promise<Resource> {
    return this.prisma.$transaction(async (tx) => {
      const resource = await tx.resource.create({
        data: {
          name: dto.name,
          type: dto.type,
          capacity: dto.capacity,
          timezone: dto.timezone,
          workStart: timeOfDayToDate(dto.workingHours.start),
          workEnd: timeOfDayToDate(dto.workingHours.end),
        },
      });
      await this.audit.record(tx, {
        actorId: actor.id,
        action: 'resource.created',
        entity: 'resource',
        entityId: resource.id,
        payload: { ...dto, workingHours: { ...dto.workingHours } },
      });
      return resource;
    });
  }

  /**
   * Updates a resource. Deactivation (isActive: true → false) also cancels every ACTIVE booking
   * of the resource that has not started yet, in the same transaction: either the resource is
   * inactive and those bookings are cancelled, or nothing changed. Bookings already in progress
   * are left alone. The row lock serialises this with booking creation, which locks the
   * resource FOR SHARE and re-checks is_active.
   */
  async update(id: string, dto: UpdateResourceDto, actor: AuthUser): Promise<DeactivationResult> {
    const result = await this.prisma.$transaction(async (tx) => {
      const [current] = await tx.$queryRaw<{ is_active: boolean }[]>`
        SELECT is_active FROM resources WHERE id = ${id}::uuid FOR UPDATE`;
      if (!current) throw notFound();

      const { isActive, workingHours, ...fields } = dto;
      const resource = await tx.resource.update({
        where: { id },
        data: {
          ...fields,
          isActive,
          ...(workingHours && {
            workStart: timeOfDayToDate(workingHours.start),
            workEnd: timeOfDayToDate(workingHours.end),
          }),
        },
      });

      const entries: AuditEntry[] = [];
      const changes = { ...fields, ...(workingHours && { workingHours: { ...workingHours } }) };
      if (Object.keys(changes).length > 0) {
        entries.push({
          actorId: actor.id,
          action: 'resource.updated',
          entity: 'resource',
          entityId: id,
          payload: { changes },
        });
      }

      let cancelledBookings: DeactivationResult['cancelledBookings'] = [];
      if (current.is_active && isActive === false) {
        cancelledBookings = await tx.$queryRaw<DeactivationResult['cancelledBookings']>`
          UPDATE bookings
             SET status = 'CANCELLED', cancelled_at = now(), cancelled_by = ${actor.id}::uuid,
                 updated_at = now()
           WHERE resource_id = ${id}::uuid AND status = 'ACTIVE' AND start_at > now()
          RETURNING id, user_id AS "userId", start_at AS "startAt", end_at AS "endAt"`;
        entries.push(
          {
            actorId: actor.id,
            action: 'resource.deactivated',
            entity: 'resource',
            entityId: id,
            payload: { cancelledBookingIds: cancelledBookings.map((b) => b.id) },
          },
          ...cancelledBookings.map(
            (b): AuditEntry => ({
              actorId: actor.id,
              action: 'booking.cancelled',
              entity: 'booking',
              entityId: b.id,
              payload: { reason: 'RESOURCE_DEACTIVATED', resourceId: id, userId: b.userId },
            }),
          ),
        );
      } else if (!current.is_active && isActive === true) {
        entries.push({
          actorId: actor.id,
          action: 'resource.activated',
          entity: 'resource',
          entityId: id,
        });
      }

      await this.audit.record(tx, ...entries);
      return { resource, cancelledBookings };
    });
    // After commit only: subscribers must never see a change that was rolled back.
    this.events.publish(
      ...result.cancelledBookings.map((b) => bookingEvent('cancelled', { ...b, resourceId: id })),
    );
    return result;
  }
}

/**
 * Prisma's `contains` puts the value into LIKE as is, so `%` and `_` would act as wildcards
 * (q=% would match every row). Escape them with LIKE's default escape character, backslash.
 */
function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

function notFound(): AppException {
  return new AppException(ErrorCode.NOT_FOUND, 'Resource not found', HttpStatus.NOT_FOUND);
}
