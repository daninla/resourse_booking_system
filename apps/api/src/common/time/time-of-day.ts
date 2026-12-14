/**
 * Wall-clock times of day ('HH:mm') ↔ the Date that Prisma uses for `@db.Time` columns
 * (1970-01-01 in UTC; only the time part is meaningful).
 */

/** 00:00 … 23:45 on a 15-minute grid. */
export const QUARTER_TIME_PATTERN = /^([01]\d|2[0-3]):(00|15|30|45)$/;

export function timeOfDayToDate(hhmm: string): Date {
  return new Date(`1970-01-01T${hhmm}:00Z`);
}

export function dateToTimeOfDay(date: Date): string {
  return date.toISOString().slice(11, 16);
}

/** Minutes since midnight, for comparisons. */
export function timeOfDayToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}
