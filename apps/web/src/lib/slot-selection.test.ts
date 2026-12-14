import { describe, expect, it } from 'vitest';
import type { SlotDto } from '@/api/generated/model';
import { availability } from '@/test/fixtures';
import { MAX_SLOTS, rangeBounds, selectSlot } from './slot-selection';

const slots = availability({ '09:45': { status: 'BOOKED' } }).slots; // 09:00 … 10:45, 09:45 taken

describe('selectSlot', () => {
  it('first click selects one slot, a later click extends the range', () => {
    const one = selectSlot(slots, null, 0);
    expect(one).toEqual({ start: 0, end: 0 });
    expect(selectSlot(slots, one, 2)).toEqual({ start: 0, end: 2 });
  });

  it('cannot extend across a booked slot: starts over instead', () => {
    expect(selectSlot(slots, { start: 0, end: 0 }, 5)).toEqual({ start: 5, end: 5 });
  });

  it('clicking the single selected slot clears it; clicking a non-free slot changes nothing', () => {
    expect(selectSlot(slots, { start: 1, end: 1 }, 1)).toBeNull();
    expect(selectSlot(slots, { start: 1, end: 1 }, 3)).toEqual({ start: 1, end: 1 });
  });

  it('an earlier click or a click after a finished range starts over', () => {
    expect(selectSlot(slots, { start: 2, end: 2 }, 0)).toEqual({ start: 0, end: 0 });
    expect(selectSlot(slots, { start: 0, end: 2 }, 1)).toEqual({ start: 1, end: 1 });
  });

  it('caps a range at 4 hours', () => {
    const many: SlotDto[] = Array.from({ length: 20 }, (_, i) => ({ ...slots[0], startAt: String(i), status: 'FREE' }));
    expect(selectSlot(many, { start: 0, end: 0 }, MAX_SLOTS - 1)).toEqual({ start: 0, end: MAX_SLOTS - 1 });
    expect(selectSlot(many, { start: 0, end: 0 }, MAX_SLOTS)).toEqual({ start: MAX_SLOTS, end: MAX_SLOTS });
  });

  it('rangeBounds gives UTC instants and the length', () => {
    expect(rangeBounds(slots, { start: 0, end: 2 })).toEqual({
      startAt: '2027-01-15T07:00:00.000Z',
      endAt: '2027-01-15T07:45:00.000Z',
      minutes: 45,
    });
  });
});
