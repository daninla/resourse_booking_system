import type { AuthUser } from '../common/auth/auth-user';
import { AppException } from '../common/errors/app.exception';
import { BookingPolicy } from './booking.policy';

const now = new Date('2027-01-10T10:00:00Z');
const inMinutes = (m: number) => new Date(now.getTime() + m * 60_000);

const author: AuthUser = { id: 'author', role: 'USER' };
const stranger: AuthUser = { id: 'stranger', role: 'USER' };
const admin: AuthUser = { id: 'admin', role: 'ADMIN' };

/** Runs fn and returns the AppException code it threw, or 'OK'. */
const outcome = (fn: () => void): string => {
  try {
    fn();
    return 'OK';
  } catch (error) {
    if (error instanceof AppException) return `${error.getStatus()} ${error.code}`;
    throw error;
  }
};

describe('BookingPolicy', () => {
  const policy = new BookingPolicy();

  describe('assertCanCancel (rule 6)', () => {
    const booking = (startsInMinutes: number) => ({ userId: author.id, startAt: inMinutes(startsInMinutes) });

    it.each([
      ['an hour before', 60, 'OK'],
      ['exactly 15 minutes before (boundary is allowed)', 15, 'OK'],
      ['14 minutes before', 14, '422 CANCELLATION_TOO_LATE'],
      ['1 second before', 1 / 60, '422 CANCELLATION_TOO_LATE'],
      ['after it started', -30, '422 CANCELLATION_TOO_LATE'],
    ])('the author, %s → %s', (_label, minutes, expected) => {
      expect(outcome(() => policy.assertCanCancel(author, booking(minutes), now))).toBe(expected);
    });

    it.each([
      ['well ahead', 60],
      ['5 minutes before', 5],
      ['after it started', -30],
    ])('an ADMIN may cancel any booking, %s', (_label, minutes) => {
      expect(outcome(() => policy.assertCanCancel(admin, booking(minutes), now))).toBe('OK');
    });

    it('another USER may not, even well ahead', () => {
      expect(outcome(() => policy.assertCanCancel(stranger, booking(600), now))).toBe('403 FORBIDDEN');
    });
  });

  describe('assertCanReschedule', () => {
    const booking = { userId: author.id, startAt: inMinutes(60) };

    it('the author may', () => {
      expect(outcome(() => policy.assertCanReschedule(author, booking))).toBe('OK');
    });

    it.each([
      ['another USER', stranger],
      ['an ADMIN (PATCH is owner-only)', admin],
    ])('%s may not', (_label, actor) => {
      expect(outcome(() => policy.assertCanReschedule(actor, booking))).toBe('403 FORBIDDEN');
    });
  });
});
