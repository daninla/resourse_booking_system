import { HttpStatus, Injectable } from '@nestjs/common';
import type { AuthUser } from '../common/auth/auth-user';
import { AppException } from '../common/errors/app.exception';
import { ErrorCode } from '../common/errors/error-codes';
import { UserRole } from '../generated/prisma/enums';

/** Authors may cancel until this long before the start. */
export const CANCEL_CUTOFF_MINUTES = 15;

/** The parts of a booking that access decisions depend on. */
export interface BookingAccessTarget {
  userId: string;
  startAt: Date;
}

/**
 * "Who may do what with a booking", in one place instead of `if`s in controllers/services.
 * Only authorization: state checks (already cancelled, slot free, ...) belong to the service.
 */
@Injectable()
export class BookingPolicy {
  /** Business rule 6: the author up to 15 minutes before the start, an ADMIN at any time. */
  assertCanCancel(actor: AuthUser, booking: BookingAccessTarget, now: Date = new Date()): void {
    if (actor.role === UserRole.ADMIN) return;
    if (booking.userId !== actor.id) {
      throw forbidden('Only the author or an admin can cancel this booking');
    }
    const minutesLeft = (booking.startAt.getTime() - now.getTime()) / 60_000;
    if (minutesLeft < CANCEL_CUTOFF_MINUTES) {
      throw new AppException(
        ErrorCode.CANCELLATION_TOO_LATE,
        `A booking can be cancelled no later than ${CANCEL_CUTOFF_MINUTES} minutes before it starts`,
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }
  }

  /** PATCH /bookings/:id is for the author only. */
  assertCanReschedule(actor: AuthUser, booking: BookingAccessTarget): void {
    if (booking.userId !== actor.id) {
      throw forbidden('Only the author can reschedule this booking');
    }
  }
}

const forbidden = (message: string) =>
  new AppException(ErrorCode.FORBIDDEN, message, HttpStatus.FORBIDDEN);
