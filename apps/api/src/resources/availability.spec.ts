import { isCalendarDate, workingDayBounds, zonedTimeToInstant } from '../common/time/zoned-time';
import { buildSlots } from './availability';

const KYIV = 'Europe/Kyiv';
const iso = (d: Date) => d.toISOString();
const me = 'user-me';
const other = 'user-other';

/** Kyiv 2027: spring forward Sun 28 Mar 03:00 EET → 04:00 EEST; fall back Sun 31 Oct 04:00 EEST → 03:00 EET. */
describe('availability', () => {
  describe('isCalendarDate', () => {
    it.each(['2027-03-28', '2028-02-29', '2027-12-31'])('accepts %s', (d) => {
      expect(isCalendarDate(d)).toBe(true);
    });
    it.each(['2027-02-29', '2027-02-30', '2027-13-01', '2027-00-10', '2027-3-28', '28.03.2027', ''])(
      'rejects %s',
      (d) => expect(isCalendarDate(d)).toBe(false),
    );
  });

  describe('zonedTimeToInstant (wall clock in the office zone → UTC)', () => {
    it('uses the offset of that very day, not of today', () => {
      expect(iso(zonedTimeToInstant('2027-01-15', '09:00', KYIV))).toBe('2027-01-15T07:00:00.000Z'); // EET +2
      expect(iso(zonedTimeToInstant('2027-07-15', '09:00', KYIV))).toBe('2027-07-15T06:00:00.000Z'); // EEST +3
      expect(iso(zonedTimeToInstant('2027-07-15', '09:00', 'America/New_York'))).toBe('2027-07-15T13:00:00.000Z');
    });

    it('a time in the spring-forward gap moves forward by the gap (03:30 → 04:30 EEST)', () => {
      expect(iso(zonedTimeToInstant('2027-03-28', '03:30', KYIV))).toBe('2027-03-28T01:30:00.000Z');
    });

    it('a time repeated on fall-back resolves to the earlier instant (03:30 EEST)', () => {
      expect(iso(zonedTimeToInstant('2027-10-31', '03:30', KYIV))).toBe('2027-10-31T00:30:00.000Z');
    });

    it('same rules in another zone (New York: gap 02:00–03:00 on 14 Mar, repeat 01:xx on 7 Nov 2027)', () => {
      const NY = 'America/New_York';
      expect(iso(zonedTimeToInstant('2027-03-14', '02:30', NY))).toBe('2027-03-14T07:30:00.000Z'); // 03:30 EDT
      expect(iso(zonedTimeToInstant('2027-11-07', '01:30', NY))).toBe('2027-11-07T05:30:00.000Z'); // 01:30 EDT
    });
  });

  describe('buildSlots', () => {
    const base = {
      timeZone: KYIV,
      bookings: [],
      // Long before the test dates: nothing is PAST, nothing is TOO_FAR … unless a test says so.
      now: new Date('2027-03-01T00:00:00Z'),
      viewerId: me,
    };
    /** `date` seen from the 1st of its month: no slot is PAST or TOO_FAR. */
    const farFuture = (date: string) => ({ ...base, date, now: new Date(`${date.slice(0, 8)}01T00:00:00Z`) });

    it('ordinary day 09:00–18:00 → 36 slots of 15 minutes, labelled in local time', () => {
      const slots = buildSlots({ ...farFuture('2027-03-10'), workStart: '09:00', workEnd: '18:00' });
      expect(slots).toHaveLength(36);
      expect(slots[0]).toMatchObject({ local: '09:00', status: 'FREE' });
      expect(iso(slots[0].startAt)).toBe('2027-03-10T07:00:00.000Z');
      expect(slots.at(-1)!.local).toBe('17:45');
      expect(iso(slots.at(-1)!.endAt)).toBe('2027-03-10T16:00:00.000Z');
      for (const s of slots) expect(s.endAt.getTime() - s.startAt.getTime()).toBe(15 * 60_000);
    });

    it('spring-forward day: 00:00–06:00 is only 5 real hours; 03:xx does not exist', () => {
      const slots = buildSlots({ ...farFuture('2027-03-28'), workStart: '00:00', workEnd: '06:00' });
      expect(slots).toHaveLength(20);
      const locals = slots.map((s) => s.local);
      expect(locals).toContain('02:45');
      expect(locals).not.toContain('03:00');
      expect(locals).not.toContain('03:45');
      // 02:45 EET is followed directly by 04:00 EEST, 15 real minutes later
      const i = locals.indexOf('02:45');
      expect(locals[i + 1]).toBe('04:00');
      expect(slots[i + 1].startAt.getTime() - slots[i].startAt.getTime()).toBe(15 * 60_000);
    });

    it('fall-back day: 00:00–06:00 is 7 real hours; 03:xx happens twice with distinct instants', () => {
      const slots = buildSlots({ ...farFuture('2027-10-31'), workStart: '00:00', workEnd: '06:00' });
      expect(slots).toHaveLength(28);
      const at3 = slots.filter((s) => s.local === '03:00');
      expect(at3.map((s) => iso(s.startAt))).toEqual(['2027-10-31T00:00:00.000Z', '2027-10-31T01:00:00.000Z']);
      expect(new Set(slots.map((s) => iso(s.startAt))).size).toBe(28);
    });

    it('working hours unaffected by the transition shift their UTC offset, not their length', () => {
      const before = buildSlots({ ...farFuture('2027-03-27'), workStart: '09:00', workEnd: '18:00' });
      const after = buildSlots({ ...farFuture('2027-03-28'), workStart: '09:00', workEnd: '18:00' });
      expect(before).toHaveLength(36);
      expect(after).toHaveLength(36);
      expect(iso(before[0].startAt)).toBe('2027-03-27T07:00:00.000Z');
      expect(iso(after[0].startAt)).toBe('2027-03-28T06:00:00.000Z');
    });

    it('working day starting inside the gap begins at the shifted time', () => {
      const slots = buildSlots({ ...farFuture('2027-03-28'), workStart: '03:30', workEnd: '05:00' });
      expect(slots.map((s) => s.local)).toEqual(['04:30', '04:45']);
    });

    it('marks PAST up to now and TOO_FAR beyond 30 days, FREE in between', () => {
      const now = new Date('2027-03-01T10:07:00Z'); // 12:07 Kyiv
      const today = buildSlots({ ...base, now, date: '2027-03-01', workStart: '09:00', workEnd: '18:00' });
      expect(today.filter((s) => s.status === 'PAST').map((s) => s.local).at(-1)).toBe('12:00'); // started before now
      expect(today.find((s) => s.local === '12:15')!.status).toBe('FREE');

      // Horizon = 2027-03-31T10:07Z = 13:07 EEST
      const last = buildSlots({ ...base, now, date: '2027-03-31', workStart: '09:00', workEnd: '18:00' });
      expect(last.find((s) => s.local === '13:00')!.status).toBe('FREE');
      expect(last.find((s) => s.local === '13:15')!.status).toBe('TOO_FAR');
      expect(last.at(-1)!.status).toBe('TOO_FAR');
    });

    it('BOOKED with half-open bounds; only own bookings expose mine + bookingId', () => {
      const bounds = workingDayBounds('2027-03-10', '10:00', '11:00', KYIV);
      const slots = buildSlots({
        ...farFuture('2027-03-10'),
        workStart: '09:00',
        workEnd: '13:00',
        bookings: [
          { id: 'b-mine', userId: me, startAt: bounds.start, endAt: bounds.end }, // 10:00–11:00
          { id: 'b-other', userId: other, startAt: bounds.end, endAt: new Date(bounds.end.getTime() + 30 * 60_000) }, // 11:00–11:30
        ],
      });
      const by = (local: string) => slots.find((s) => s.local === local)!;

      expect(by('09:45').status).toBe('FREE'); // ends exactly when the booking starts
      for (const l of ['10:00', '10:15', '10:30', '10:45']) {
        expect(by(l)).toMatchObject({ status: 'BOOKED', mine: true, bookingId: 'b-mine' });
      }
      expect(by('11:00')).toEqual(expect.objectContaining({ status: 'BOOKED' }));
      expect(by('11:00')).not.toHaveProperty('mine');
      expect(by('11:00')).not.toHaveProperty('bookingId');
      expect(by('11:30').status).toBe('FREE'); // [11:00, 11:30) does not cover 11:30
    });

    it('BOOKED wins over PAST (a booking in progress is still shown as taken)', () => {
      const now = new Date('2027-03-10T08:20:00Z'); // 10:20 Kyiv
      const b = workingDayBounds('2027-03-10', '10:00', '11:00', KYIV);
      const slots = buildSlots({ ...base, now, date: '2027-03-10', workStart: '09:00', workEnd: '12:00', bookings: [{ id: 'b', userId: other, startAt: b.start, endAt: b.end }] });
      expect(slots.find((s) => s.local === '10:00')!.status).toBe('BOOKED');
      expect(slots.find((s) => s.local === '09:45')!.status).toBe('PAST');
    });
  });
});
