import { describe, expect, it } from 'vitest';
import { bookingIntervalError } from './booking-rules';

const kyiv = { timezone: 'Europe/Kyiv', workingHours: { start: '09:00', end: '18:00' } };
const now = () => new Date('2027-01-10T08:00:00Z');
const check = (startAt: string, endAt: string, resource = kyiv) => bookingIntervalError(resource, startAt, endAt, now);

describe('booking rules (client copy of the API rules)', () => {
  it('accepts a valid interval; [) bounds: may end exactly at closing time', () => {
    expect(check('2027-01-15T08:00:00Z', '2027-01-15T09:00:00Z')).toBeNull(); // 10:00–11:00 Kyiv
    expect(check('2027-01-15T15:00:00Z', '2027-01-15T16:00:00Z')).toBeNull(); // 17:00–18:00
  });

  it.each([
    ['off the 15-minute grid', '2027-01-15T08:10:00Z', '2027-01-15T09:10:00Z', 'Час має бути кратним 15 хвилинам'],
    ['longer than 4 h', '2027-01-15T07:00:00Z', '2027-01-15T11:15:00Z', 'Тривалість — від 15 хвилин до 4 годин'],
    ['empty', '2027-01-15T08:00:00Z', '2027-01-15T08:00:00Z', 'Тривалість — від 15 хвилин до 4 годин'],
    ['in the past', '2027-01-09T08:00:00Z', '2027-01-09T09:00:00Z', 'Не можна бронювати час, що вже минув'],
    ['more than 30 days ahead', '2027-02-10T08:00:00Z', '2027-02-10T09:00:00Z', 'Бронювати можна щонайбільше на 30 днів уперед'],
    ['before opening (08:45 Kyiv)', '2027-01-15T06:45:00Z', '2027-01-15T07:45:00Z', 'Цей час поза робочими годинами ресурсу'],
    ['after closing (17:30–18:15 Kyiv)', '2027-01-15T15:30:00Z', '2027-01-15T16:15:00Z', 'Цей час поза робочими годинами ресурсу'],
  ])('%s → error', (_label, startAt, endAt, message) => {
    expect(check(startAt, endAt)).toBe(message);
  });

  it("uses the office time zone, not the browser's", () => {
    const ny = { timezone: 'America/New_York', workingHours: { start: '09:00', end: '17:00' } };
    // 14:00Z = 09:00 in New York (EST, UTC-5): open there, although Kyiv would say 16:00.
    expect(check('2027-01-15T14:00:00Z', '2027-01-15T15:00:00Z', ny)).toBeNull();
    // 13:00Z = 08:00 in New York: closed.
    expect(check('2027-01-15T13:00:00Z', '2027-01-15T14:00:00Z', ny)).toBe('Цей час поза робочими годинами ресурсу');
  });

  it('DST: on the spring-forward day an early-hours resource keeps its local hours', () => {
    // Kyiv, 2027-03-28: 03:00 → 04:00. Window 00:00–06:00 local = 22:00Z (27th) … 03:00Z.
    const night = { timezone: 'Europe/Kyiv', workingHours: { start: '00:00', end: '06:00' } };
    const march = () => new Date('2027-03-20T00:00:00Z');
    // 02:00–04:00 local is only 1 real hour (00:00Z–01:00Z).
    expect(bookingIntervalError(night, '2027-03-28T00:00:00Z', '2027-03-28T01:00:00Z', march)).toBeNull();
    // 05:00–07:00 local (02:00Z–04:00Z) runs past 06:00 local.
    expect(bookingIntervalError(night, '2027-03-28T02:00:00Z', '2027-03-28T04:00:00Z', march)).toBe('Цей час поза робочими годинами ресурсу');
  });
});
