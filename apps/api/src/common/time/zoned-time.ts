import { tzOffset } from '@date-fns/tz';

/** Calendar days and wall-clock times in IANA time zones, independent of the host's zone. */

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

/** True for an existing calendar day 'YYYY-MM-DD' (rejects 2027-02-30). */
export function isCalendarDate(value: string): boolean {
  const m = DATE_PATTERN.exec(value);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const probe = new Date(Date.UTC(y, mo - 1, d));
  return probe.getUTCFullYear() === y && probe.getUTCMonth() === mo - 1 && probe.getUTCDate() === d;
}

const MS_PER_MINUTE = 60_000;
const MS_PER_DAY = 24 * 60 * MS_PER_MINUTE;

/**
 * The instant at which the wall clock in `timeZone` shows `date` `hhmm`.
 *
 * Around DST transitions this follows the "compatible" rule (as JS Date and Temporal do):
 * - a time that does not exist (spring-forward gap) is moved forward by the gap length,
 *   e.g. 03:30 on the Kyiv spring-forward day → 04:30 EEST;
 * - a time that exists twice (fall-back) resolves to the earlier instant.
 *
 * Implemented with explicit offsets instead of `new TZDate(y, m, d, …)`, whose choice for
 * ambiguous times depends on the host's own time zone (it differs between a laptop and a UTC
 * container). Assumes at most one offset change within a day of the given time.
 */
export function zonedTimeToInstant(date: string, hhmm: string, timeZone: string): Date {
  const [y, mo, d] = date.split('-').map(Number);
  const [h, mi] = hhmm.split(':').map(Number);
  const wall = Date.UTC(y, mo - 1, d, h, mi); // the wall-clock reading, as if it were UTC

  const offsetBefore = tzOffset(timeZone, new Date(wall - MS_PER_DAY));
  const offsetAfter = tzOffset(timeZone, new Date(wall + MS_PER_DAY));
  // An offset is a valid reading of `wall` if the zone really has that offset at that instant.
  const candidates = [offsetBefore, offsetAfter]
    .filter((offset) => tzOffset(timeZone, new Date(wall - offset * MS_PER_MINUTE)) === offset)
    .map((offset) => wall - offset * MS_PER_MINUTE);

  if (candidates.length === 0) {
    // In the gap: read the wall clock with the pre-transition offset → lands after the gap.
    return new Date(wall - offsetBefore * MS_PER_MINUTE);
  }
  return new Date(Math.min(...candidates)); // ambiguous → earlier instant
}

/** [start, end) instants of the working day `date` of a resource. */
export function workingDayBounds(
  date: string,
  workStart: string,
  workEnd: string,
  timeZone: string,
): { start: Date; end: Date } {
  return {
    start: zonedTimeToInstant(date, workStart, timeZone),
    end: zonedTimeToInstant(date, workEnd, timeZone),
  };
}
