import { AppException } from '../common/errors/app.exception';
import { assertValidInterval, assertWithinWorkingHours } from './booking-rules';

const now = new Date('2027-03-01T10:07:00Z');
const at = (iso: string) => new Date(iso);

function codeOf(fn: () => void): string | undefined {
  try {
    fn();
    return undefined;
  } catch (error) {
    expect(error).toBeInstanceOf(AppException);
    expect((error as AppException).getStatus()).toBe(422);
    return (error as AppException).code;
  }
}

describe('booking rules', () => {
  describe('assertValidInterval', () => {
    const check = (start: string, end: string) => codeOf(() => assertValidInterval(at(start), at(end), now));

    it.each([
      ['15 minutes', '2027-03-02T08:00:00Z', '2027-03-02T08:15:00Z'],
      ['exactly 4 hours', '2027-03-02T08:00:00Z', '2027-03-02T12:00:00Z'],
      ['the first slot after now', '2027-03-01T10:15:00Z', '2027-03-01T10:30:00Z'],
      ['exactly 30 days ahead (horizon is 2027-03-31T10:07Z)', '2027-03-31T10:00:00Z', '2027-03-31T10:15:00Z'],
    ])('accepts %s', (_label, start, end) => {
      expect(check(start, end)).toBeUndefined();
    });

    it.each([
      ['start off the grid', '2027-03-02T08:05:00Z', '2027-03-02T09:05:00Z', 'BOOKING_NOT_ALIGNED'],
      ['seconds', '2027-03-02T08:00:30Z', '2027-03-02T09:00:00Z', 'BOOKING_NOT_ALIGNED'],
      ['end before start', '2027-03-02T09:00:00Z', '2027-03-02T08:00:00Z', 'BOOKING_DURATION_INVALID'],
      ['zero length', '2027-03-02T09:00:00Z', '2027-03-02T09:00:00Z', 'BOOKING_DURATION_INVALID'],
      ['4 h 15 min', '2027-03-02T08:00:00Z', '2027-03-02T12:15:00Z', 'BOOKING_DURATION_INVALID'],
      ['a slot that already started', '2027-03-01T10:00:00Z', '2027-03-01T10:30:00Z', 'BOOKING_IN_PAST'],
      ['yesterday', '2027-02-28T10:00:00Z', '2027-02-28T11:00:00Z', 'BOOKING_IN_PAST'],
      ['one slot past the horizon', '2027-03-31T10:15:00Z', '2027-03-31T10:30:00Z', 'BOOKING_TOO_FAR'],
    ])('rejects %s → %s', (_label, start, end, code) => {
      expect(check(start, end)).toBe(code);
    });
  });

  describe('assertWithinWorkingHours (office time zone, not UTC)', () => {
    const kyiv = { timezone: 'Europe/Kyiv', workStart: '09:00', workEnd: '18:00' };
    const check = (start: string, end: string, r = kyiv) =>
      codeOf(() => assertWithinWorkingHours(at(start), at(end), r));

    it('accepts the whole working day and its edges (09:00–18:00 Kyiv = 07:00–16:00Z in winter)', () => {
      expect(check('2027-03-10T07:00:00Z', '2027-03-10T09:00:00Z')).toBeUndefined();
      expect(check('2027-03-10T14:00:00Z', '2027-03-10T16:00:00Z')).toBeUndefined();
    });

    it.each([
      ['starts before opening', '2027-03-10T06:45:00Z', '2027-03-10T07:30:00Z'],
      ['ends after closing', '2027-03-10T15:30:00Z', '2027-03-10T16:15:00Z'],
      ['entirely at night', '2027-03-10T22:00:00Z', '2027-03-10T23:00:00Z'],
    ])('rejects a booking that %s', (_label, start, end) => {
      expect(check(start, end)).toBe('OUTSIDE_WORKING_HOURS');
    });

    it('follows the summer offset: 09:00 Kyiv is 06:00Z after the switch', () => {
      expect(check('2027-03-29T06:00:00Z', '2027-03-29T07:00:00Z')).toBeUndefined();
      expect(check('2027-03-26T06:00:00Z', '2027-03-26T07:00:00Z')).toBe('OUTSIDE_WORKING_HOURS'); // 08:00 EET
    });

    it('uses the resource zone: 09:00 New York is fine, 09:00 Kyiv (02:00 NY) is not', () => {
      const ny = { timezone: 'America/New_York', workStart: '09:00', workEnd: '18:00' };
      expect(check('2027-03-10T14:00:00Z', '2027-03-10T15:00:00Z', ny)).toBeUndefined();
      expect(check('2027-03-10T07:00:00Z', '2027-03-10T08:00:00Z', ny)).toBe('OUTSIDE_WORKING_HOURS');
    });
  });
});
