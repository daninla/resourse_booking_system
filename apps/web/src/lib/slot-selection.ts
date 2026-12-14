import type { SlotDto } from '@/api/generated/model';

/** 4 hours of 15-minute slots. */
export const MAX_SLOTS = 16;

export interface SlotRange {
  start: number;
  end: number; // inclusive
}

const free = (slots: SlotDto[], from: number, to: number) => slots.slice(from, to + 1).every((s) => s.status === 'FREE');

/**
 * Two-click range selection: the first click picks the start slot, a second click on a later
 * slot extends the range to it (only across FREE slots, at most 4 h). Clicking the single
 * selected slot again clears it; any other click starts over.
 */
export function selectSlot(slots: SlotDto[], current: SlotRange | null, index: number): SlotRange | null {
  if (slots[index]?.status !== 'FREE') return current;
  if (current && current.start === current.end) {
    if (index === current.start) return null;
    if (index > current.start && index - current.start < MAX_SLOTS && free(slots, current.start, index)) {
      return { start: current.start, end: index };
    }
  }
  return { start: index, end: index };
}

export function rangeBounds(slots: SlotDto[], range: SlotRange): { startAt: string; endAt: string; minutes: number } {
  const startAt = slots[range.start].startAt;
  const endAt = slots[range.end].endAt;
  return { startAt, endAt, minutes: (Date.parse(endAt) - Date.parse(startAt)) / 60_000 };
}
