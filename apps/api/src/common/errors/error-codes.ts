/**
 * Machine-readable error codes returned in `{ code, message, details? }`.
 * Feature modules add their own (BOOKING_OVERLAP, ...) as they are implemented.
 */
export const ErrorCode = {
  VALIDATION_ERROR: 'VALIDATION_ERROR',
  BAD_REQUEST: 'BAD_REQUEST',
  UNAUTHORIZED: 'UNAUTHORIZED',
  FORBIDDEN: 'FORBIDDEN',
  NOT_FOUND: 'NOT_FOUND',
  METHOD_NOT_ALLOWED: 'METHOD_NOT_ALLOWED',
  CONFLICT: 'CONFLICT',
  PAYLOAD_TOO_LARGE: 'PAYLOAD_TOO_LARGE',
  UNPROCESSABLE_ENTITY: 'UNPROCESSABLE_ENTITY',
  TOO_MANY_REQUESTS: 'TOO_MANY_REQUESTS',
  INTERNAL_ERROR: 'INTERNAL_ERROR',
  INVALID_CURSOR: 'INVALID_CURSOR',
  // Auth
  INVALID_CREDENTIALS: 'INVALID_CREDENTIALS',
  INVALID_REFRESH_TOKEN: 'INVALID_REFRESH_TOKEN',
  REFRESH_TOKEN_REUSED: 'REFRESH_TOKEN_REUSED',
  // Bookings: business rules (422)
  CANCELLATION_TOO_LATE: 'CANCELLATION_TOO_LATE',
  BOOKING_NOT_ALIGNED: 'BOOKING_NOT_ALIGNED',
  BOOKING_DURATION_INVALID: 'BOOKING_DURATION_INVALID',
  BOOKING_IN_PAST: 'BOOKING_IN_PAST',
  BOOKING_TOO_FAR: 'BOOKING_TOO_FAR',
  OUTSIDE_WORKING_HOURS: 'OUTSIDE_WORKING_HOURS',
  ACTIVE_LIMIT_REACHED: 'ACTIVE_LIMIT_REACHED',
  BOOKING_ALREADY_STARTED: 'BOOKING_ALREADY_STARTED',
  // Idempotency-Key
  IDEMPOTENCY_KEY_REUSED: 'IDEMPOTENCY_KEY_REUSED',
  IDEMPOTENCY_IN_PROGRESS: 'IDEMPOTENCY_IN_PROGRESS',
  // Bookings: state conflicts (409)
  RESOURCE_INACTIVE: 'RESOURCE_INACTIVE',
  BOOKING_NOT_ACTIVE: 'BOOKING_NOT_ACTIVE',
  // Database integrity (see prisma/db-error.mapper.ts)
  CONSTRAINT_VIOLATION: 'CONSTRAINT_VIOLATION',
  BOOKING_OVERLAP: 'BOOKING_OVERLAP',
  EMAIL_TAKEN: 'EMAIL_TAKEN',
} as const;

export type ErrorCode = (typeof ErrorCode)[keyof typeof ErrorCode];

/** Fallback code for HttpExceptions thrown without an explicit code (e.g. Nest's own 404). */
export function codeForStatus(status: number): string {
  switch (status) {
    case 400:
      return ErrorCode.BAD_REQUEST;
    case 401:
      return ErrorCode.UNAUTHORIZED;
    case 403:
      return ErrorCode.FORBIDDEN;
    case 404:
      return ErrorCode.NOT_FOUND;
    case 405:
      return ErrorCode.METHOD_NOT_ALLOWED;
    case 409:
      return ErrorCode.CONFLICT;
    case 413:
      return ErrorCode.PAYLOAD_TOO_LARGE;
    case 422:
      return ErrorCode.UNPROCESSABLE_ENTITY;
    case 429:
      return ErrorCode.TOO_MANY_REQUESTS;
    default:
      return status >= 500 ? ErrorCode.INTERNAL_ERROR : ErrorCode.BAD_REQUEST;
  }
}
