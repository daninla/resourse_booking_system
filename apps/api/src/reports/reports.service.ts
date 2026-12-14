import { HttpStatus, Injectable } from '@nestjs/common';
import { MAX_BOOKING_MINUTES } from '../bookings/booking-rules';
import { AppException } from '../common/errors/app.exception';
import { ErrorCode } from '../common/errors/error-codes';
import type { ResourceType } from '../generated/prisma/enums';
import { PrismaService } from '../prisma/prisma.service';
import type { UtilizationReportDto, UtilizationRowDto } from './dto/utilization.dto';

/** Longest period one report may cover (the per-day working-hours series grows with it). */
export const MAX_REPORT_DAYS = 366;

interface UtilizationRow {
  resource_id: string;
  name: string;
  type: ResourceType;
  is_active: boolean;
  bookings_count: number;
  booked_hours: number;
  available_hours: number;
  utilization_pct: number;
  rank_in_type: number;
}

@Injectable()
export class ReportsService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Utilization per resource over [from, to), in one raw SQL statement:
   *
   * - `work_windows`: one row per resource per local calendar day touched by the period. The day's
   *   working window is built as a local timestamp (`day + work_start`) and converted with the
   *   resource's own time zone (`AT TIME ZONE`), so DST days are 1 h shorter or longer. Each
   *   window is clipped to the period.
   * - `booked`: ACTIVE bookings overlapping the period; each is clipped to the period, so a booking
   *   that sticks out of it only counts its inside part. `start_at >= from - max duration` turns
   *   "overlaps" into a range on the (resource_id, start_at, id) index.
   * - `stats`: joins both; resources without bookings stay in with zeros.
   * - final SELECT: `RANK() OVER (PARTITION BY type ORDER BY utilization DESC)`.
   */
  async utilization(fromIso: string, toIso: string): Promise<UtilizationReportDto> {
    const from = new Date(fromIso);
    const to = new Date(toIso);
    if (to <= from) {
      throw new AppException(ErrorCode.VALIDATION_ERROR, '`to` must be after `from`', HttpStatus.BAD_REQUEST, [
        { field: 'to', messages: ['to must be after from'] },
      ]);
    }
    if (to.getTime() - from.getTime() > MAX_REPORT_DAYS * 86_400_000) {
      throw new AppException(
        ErrorCode.VALIDATION_ERROR,
        `The period must not exceed ${MAX_REPORT_DAYS} days`,
        HttpStatus.BAD_REQUEST,
        [{ field: 'to', messages: [`period must not exceed ${MAX_REPORT_DAYS} days`] }],
      );
    }

    const rows = await this.prisma.$queryRaw<UtilizationRow[]>`
      WITH period AS (
        SELECT ${from}::timestamptz AS p_from, ${to}::timestamptz AS p_to
      ),
      work_windows AS (
        SELECT r.id AS resource_id,
               GREATEST((d.day + r.work_start) AT TIME ZONE r.timezone, p.p_from) AS w_start,
               LEAST((d.day + r.work_end) AT TIME ZONE r.timezone, p.p_to)       AS w_end
          FROM resources r
         CROSS JOIN period p
         CROSS JOIN LATERAL generate_series(
                 (p.p_from AT TIME ZONE r.timezone)::date::timestamp,
                 (p.p_to   AT TIME ZONE r.timezone)::date::timestamp,
                 interval '1 day'
               ) AS d(day)
      ),
      available AS (
        SELECT resource_id,
               SUM(GREATEST(EXTRACT(EPOCH FROM w_end - w_start), 0)) / 3600 AS hours
          FROM work_windows
         GROUP BY resource_id
      ),
      booked AS (
        SELECT b.resource_id,
               COUNT(*) AS bookings_count,
               SUM(EXTRACT(EPOCH FROM LEAST(b.end_at, p.p_to) - GREATEST(b.start_at, p.p_from))) / 3600 AS hours
          FROM bookings b
         CROSS JOIN period p
         WHERE b.status = 'ACTIVE'
           AND b.start_at <  p.p_to
           AND b.end_at   >  p.p_from
           AND b.start_at >= p.p_from - make_interval(mins => ${MAX_BOOKING_MINUTES}::int)
         GROUP BY b.resource_id
      ),
      stats AS (
        SELECT r.id, r.name, r.type, r.is_active,
               COALESCE(bk.bookings_count, 0) AS bookings_count,
               COALESCE(bk.hours, 0)          AS booked_hours,
               COALESCE(av.hours, 0)          AS available_hours,
               CASE WHEN COALESCE(av.hours, 0) > 0
                    THEN COALESCE(bk.hours, 0) * 100 / av.hours
                    ELSE 0 END                AS utilization
          FROM resources r
          LEFT JOIN available av ON av.resource_id = r.id
          LEFT JOIN booked    bk ON bk.resource_id = r.id
      )
      SELECT id                                       AS resource_id,
             name,
             type,
             is_active,
             bookings_count::int                      AS bookings_count,
             ROUND(booked_hours::numeric, 2)::float8    AS booked_hours,
             ROUND(available_hours::numeric, 2)::float8 AS available_hours,
             ROUND(utilization::numeric, 1)::float8     AS utilization_pct,
             RANK() OVER (PARTITION BY type ORDER BY utilization DESC)::int AS rank_in_type
        FROM stats
       ORDER BY type, rank_in_type, name`;

    return {
      from,
      to,
      items: rows.map(
        (r): UtilizationRowDto => ({
          resourceId: r.resource_id,
          name: r.name,
          type: r.type,
          isActive: r.is_active,
          bookingsCount: r.bookings_count,
          bookedHours: r.booked_hours,
          availableHours: r.available_hours,
          utilizationPct: r.utilization_pct,
          rankInType: r.rank_in_type,
        }),
      ),
    };
  }
}
