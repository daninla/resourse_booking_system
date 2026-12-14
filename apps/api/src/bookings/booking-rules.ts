import { TZDate } from '@date-fns/tz';
import { HttpStatus } from '@nestjs/common';
import { format } from 'date-fns';
import { AppException } from '../common/errors/app.exception';
import { ErrorCode } from '../common/errors/error-codes';
import { workingDayBounds } from '../common/time/zoned-time';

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

const rule = (code: ErrorCode, message: string) =>
  new AppException(code, message, HttpStatus.UNPROCESSABLE_ENTITY);

/**
 * Rules 2 and 3, which need nothing but the interval and the clock:
 * 15-minute grid, 15 min – 4 h long, starts in the future but within 30 days.
 * Same definitions as the slot statuses of availability (PAST: start <= now, TOO_FAR: start > horizon).
 */
export function assertValidInterval(startAt: Date, endAt: Date, now: Date): void {
  if (startAt.getTime() % SLOT_MS !== 0 || endAt.getTime() % SLOT_MS !== 0) {
    throw rule(ErrorCode.BOOKING_NOT_ALIGNED, `Start and end must be on a ${SLOT_MINUTES}-minute grid`);
  }
  const minutes = (endAt.getTime() - startAt.getTime()) / MS_PER_MINUTE;
  if (minutes < MIN_BOOKING_MINUTES || minutes > MAX_BOOKING_MINUTES) {
    throw rule(
      ErrorCode.BOOKING_DURATION_INVALID,
      `A booking must last from ${MIN_BOOKING_MINUTES} minutes to ${MAX_BOOKING_MINUTES / 60} hours`,
    );
  }
  if (startAt.getTime() <= now.getTime()) {
    throw rule(ErrorCode.BOOKING_IN_PAST, 'A booking must start in the future');
  }
  if (startAt.getTime() > latestBookableStart(now).getTime()) {
    throw rule(ErrorCode.BOOKING_TOO_FAR, `A booking can start at most ${MAX_DAYS_AHEAD} days ahead`);
  }
}

/**
 * Rule 4: the whole interval lies inside the working hours of the local day it starts on, in the
 * resource's (office) time zone. Overnight hours are not supported, so it cannot span two days.
 */
export function assertWithinWorkingHours(
  startAt: Date,
  endAt: Date,
  resource: { timezone: string; workStart: string; workEnd: string },
): void {
  const localDay = format(new TZDate(startAt.getTime(), resource.timezone), 'yyyy-MM-dd');
  const day = workingDayBounds(localDay, resource.workStart, resource.workEnd, resource.timezone);
  if (startAt < day.start || endAt > day.end) {
    throw rule(
      ErrorCode.OUTSIDE_WORKING_HOURS,
      `The resource is open ${resource.workStart}–${resource.workEnd} (${resource.timezone})`,
    );
  }
}

export function activeLimitReached(): AppException {
  return rule(
    ErrorCode.ACTIVE_LIMIT_REACHED,
    `At most ${MAX_ACTIVE_BOOKINGS_PER_USER} active upcoming bookings per user`,
  );
}
