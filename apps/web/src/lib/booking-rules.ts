import { z } from 'zod';
import { formatInZone } from '@/lib/time';

/**
 * Client copy of the booking rules (the API enforces them again; this only gives instant feedback).
 * Times are UTC instants; working hours are local to the resource's time zone.
 */
export const SLOT_MINUTES = 15;
export const MIN_BOOKING_MINUTES = 15;
export const MAX_BOOKING_MINUTES = 4 * 60;
export const MAX_DAYS_AHEAD = 30;

const SLOT_MS = SLOT_MINUTES * 60_000;

export const bookingTitleSchema = z.string().trim().min(1, 'Вкажіть назву').max(200, 'Не довше 200 символів');

export const bookingFormSchema = z.object({ title: bookingTitleSchema });
export type BookingFormValues = z.infer<typeof bookingFormSchema>;

export interface BookableResource {
  timezone: string;
  workingHours: { start: string; end: string };
}

const minutesOf = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/** Interval [startAt, endAt) checked against rules 2–4 for one resource. */
export function bookingIntervalSchema(resource: BookableResource, now: () => Date = () => new Date()) {
  return z
    .object({ startAt: z.iso.datetime({ offset: true }), endAt: z.iso.datetime({ offset: true }) })
    .superRefine(({ startAt, endAt }, ctx) => {
      const start = Date.parse(startAt);
      const end = Date.parse(endAt);
      const issue = (message: string) => ctx.addIssue({ code: 'custom', message, path: ['startAt'] });

      if (start % SLOT_MS !== 0 || end % SLOT_MS !== 0) return issue('Час має бути кратним 15 хвилинам');
      const minutes = (end - start) / 60_000;
      if (minutes < MIN_BOOKING_MINUTES || minutes > MAX_BOOKING_MINUTES) return issue('Тривалість — від 15 хвилин до 4 годин');
      const t = now().getTime();
      if (start <= t) return issue('Не можна бронювати час, що вже минув');
      if (start > t + MAX_DAYS_AHEAD * 86_400_000) return issue('Бронювати можна щонайбільше на 30 днів уперед');

      // Working hours in the office zone: same local day, start/end inside [start, end].
      const tz = resource.timezone;
      const sameDay = formatInZone(start, tz, 'yyyy-MM-dd') === formatInZone(end - 1, tz, 'yyyy-MM-dd');
      const localStart = minutesOf(formatInZone(start, tz, 'HH:mm'));
      const localEnd = localStart + minutes; // real minutes: on a DST day the wall clock may jump
      if (
        !sameDay ||
        localStart < minutesOf(resource.workingHours.start) ||
        minutesOf(formatInZone(end, tz, 'HH:mm')) > minutesOf(resource.workingHours.end) ||
        localEnd > 24 * 60
      ) {
        return issue('Цей час поза робочими годинами ресурсу');
      }
    });
}

/** First rule violation for the interval, or null if it is fine. */
export function bookingIntervalError(resource: BookableResource, startAt: string, endAt: string, now?: () => Date): string | null {
  const result = bookingIntervalSchema(resource, now).safeParse({ startAt, endAt });
  return result.success ? null : (result.error.issues[0]?.message ?? 'Некоректний інтервал');
}
