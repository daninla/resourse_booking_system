import { z } from 'zod';
import type { ResourceDto } from '@/api/generated/model';

/** Every quarter of an hour: working hours must sit on the 15-minute grid (API rule). */
export const QUARTER_TIMES = Array.from({ length: 96 }, (_, i) => `${String(Math.floor(i / 4)).padStart(2, '0')}:${String((i % 4) * 15).padStart(2, '0')}`);

/**
 * IANA zones for the picker. Browsers list canonical ids only and differ in which those are:
 * Chromium has `Europe/Kiev` but not `Europe/Kyiv`, and no `UTC` at all. The API (Node ICU)
 * accepts both, so the common ones are always added.
 */
export function timeZoneOptions(current?: string): string[] {
  let all: string[] = [];
  try {
    all = Intl.supportedValuesOf('timeZone');
  } catch {
    /* very old browser: the fallbacks below */
  }
  return [...new Set(['UTC', 'Europe/Kyiv', ...(current ? [current] : []), ...all])].sort((a, b) =>
    a === 'UTC' ? -1 : b === 'UTC' ? 1 : a.localeCompare(b),
  );
}

const isTimeZone = (tz: string) => {
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
};

/** Mirrors CreateResourceDto / WorkingHoursDto of the API. */
export const resourceFormSchema = z
  .object({
    name: z.string().trim().min(1, 'Вкажіть назву').max(100, 'Не довше 100 символів'),
    type: z.enum(['ROOM', 'DESK', 'EQUIPMENT']),
    capacity: z
      .number({ error: 'Вкажіть число' })
      .int('Ціле число')
      .min(1, 'Щонайменше 1')
      .max(1000, 'Не більше 1000'),
    timezone: z.string().refine(isTimeZone, 'Невідомий часовий пояс'),
    start: z.string().refine((t) => QUARTER_TIMES.includes(t), 'Час кратний 15 хвилинам'),
    end: z.string().refine((t) => QUARTER_TIMES.includes(t), 'Час кратний 15 хвилинам'),
  })
  .refine((v) => v.end > v.start, { path: ['end'], message: 'Кінець має бути пізніше за початок' });

export type ResourceFormValues = z.infer<typeof resourceFormSchema>;

export const RESOURCE_FORM_FIELDS = ['name', 'type', 'capacity', 'timezone', 'start', 'end'] as const;
/** API field names → form fields, for server validation errors. */
export const RESOURCE_FIELD_MAP = { 'workingHours.start': 'start', 'workingHours.end': 'end', workingHours: 'end' } as const;

export const toFormValues = (r?: ResourceDto): ResourceFormValues => ({
  name: r?.name ?? '',
  type: r?.type ?? 'ROOM',
  capacity: r?.capacity ?? 4,
  timezone: r?.timezone ?? 'Europe/Kyiv',
  start: r?.workingHours.start ?? '09:00',
  end: r?.workingHours.end ?? '18:00',
});

export const toApiBody = (v: ResourceFormValues) => ({
  name: v.name,
  type: v.type,
  capacity: v.capacity,
  timezone: v.timezone,
  workingHours: { start: v.start, end: v.end },
});
