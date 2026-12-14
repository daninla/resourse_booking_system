/** Business rules of the booking domain, shared by availability and booking creation. */

/** Slot grid: start and end times are multiples of this (also a DB CHECK). */
export const SLOT_MINUTES = 15;
export const MIN_BOOKING_MINUTES = 15;
export const MAX_BOOKING_MINUTES = 4 * 60;
/** A booking may start at most this many days from now. */
export const MAX_DAYS_AHEAD = 30;
/** ACTIVE bookings that have not ended yet, per user. */
export const MAX_ACTIVE_BOOKINGS_PER_USER = 3;

const MS_PER_MINUTE = 60_000;
export const SLOT_MS = SLOT_MINUTES * MS_PER_MINUTE;
export const MAX_AHEAD_MS = MAX_DAYS_AHEAD * 24 * 60 * MS_PER_MINUTE;

/** Latest instant a booking may start at, seen from `now`. */
export function latestBookableStart(now: Date): Date {
  return new Date(now.getTime() + MAX_AHEAD_MS);
}
