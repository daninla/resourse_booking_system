import { TZDate } from '@date-fns/tz';
import { addDays, format, parseISO } from 'date-fns';
import { uk } from 'date-fns/locale';

/** Formats an instant as wall-clock time in an IANA zone (the resource's, not the browser's). */
export function formatInZone(instant: string | Date, timeZone: string, pattern: string): string {
  return format(new TZDate(new Date(instant).getTime(), timeZone), pattern, { locale: uk });
}

/** Today's calendar date ('yyyy-MM-dd') in a zone. */
export function todayInZone(timeZone: string, now: Date = new Date()): string {
  return formatInZone(now, timeZone, 'yyyy-MM-dd');
}

/** Calendar arithmetic on 'yyyy-MM-dd' (no time zone involved). */
export function shiftDate(date: string, days: number): string {
  return format(addDays(parseISO(date), days), 'yyyy-MM-dd');
}

export function formatDayLabel(date: string): string {
  return format(parseISO(date), 'EEEE, d MMMM', { locale: uk });
}

export function formatDuration(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return [h ? `${h} год` : '', m ? `${m} хв` : ''].filter(Boolean).join(' ') || '0 хв';
}

/** "Пн, 14 груд., 10:00–11:30" in the given zone. */
export function formatRange(startAt: string, endAt: string, timeZone: string): string {
  return `${formatInZone(startAt, timeZone, 'EEEEEE, d MMM')}, ${formatInZone(startAt, timeZone, 'HH:mm')}–${formatInZone(endAt, timeZone, 'HH:mm')}`;
}

export const browserTimeZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone;
