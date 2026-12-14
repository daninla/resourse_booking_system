import { HttpStatus } from '@nestjs/common';
import type { ErrorMapper } from '../common/errors/all-exceptions.filter';
import { ErrorCode } from '../common/errors/error-codes';

/** PostgreSQL SQLSTATE codes we care about (class 23 = integrity constraint violation). */
export const SqlState = {
  UNIQUE_VIOLATION: '23505',
  EXCLUSION_VIOLATION: '23P01',
  CHECK_VIOLATION: '23514',
  FOREIGN_KEY_VIOLATION: '23503',
  NOT_NULL_VIOLATION: '23502',
} as const;

export interface DbErrorInfo {
  sqlState: string;
  constraint?: string;
}

/**
 * Pulls the PostgreSQL SQLSTATE and constraint name out of a Prisma error.
 *
 * Prisma's own error code is not reliable for this: the same exclusion violation is P2039
 * through the model API and P2010 through $executeRaw. The driver adapter, however, always
 * forwards the original SQLSTATE in `meta.driverAdapterError.cause.originalCode`.
 */
export function extractDbError(error: unknown): DbErrorInfo | undefined {
  const cause = (error as { meta?: { driverAdapterError?: { cause?: unknown } } } | null)?.meta
    ?.driverAdapterError?.cause as
    | { originalCode?: unknown; originalMessage?: unknown; constraint?: { index?: unknown } }
    | undefined;
  if (!cause || typeof cause.originalCode !== 'string') return undefined;

  const fromAdapter = typeof cause.constraint?.index === 'string' ? cause.constraint.index : undefined;
  const fromMessage =
    typeof cause.originalMessage === 'string'
      ? /constraint "([^"]+)"/.exec(cause.originalMessage)?.[1]
      : undefined;

  return { sqlState: cause.originalCode, constraint: fromAdapter ?? fromMessage };
}

/** Constraints with a dedicated, client-actionable error code. */
const KNOWN_CONSTRAINTS: Record<string, { code: string; message: string }> = {
  bookings_no_overlap: {
    code: ErrorCode.BOOKING_OVERLAP,
    message: 'This time slot is already booked for the resource',
  },
  users_email_key: {
    code: ErrorCode.EMAIL_TAKEN,
    message: 'This email is already registered',
  },
};

/**
 * Every integrity-constraint violation (SQLSTATE class 23) becomes 409 Conflict instead of 500.
 * The database is the final guard; reaching it means the request conflicts with stored data.
 */
export const dbErrorMapper: ErrorMapper = (error) => {
  const info = extractDbError(error);
  if (!info || !info.sqlState.startsWith('23')) return undefined;

  const known = info.constraint ? KNOWN_CONSTRAINTS[info.constraint] : undefined;
  if (known) return { status: HttpStatus.CONFLICT, body: { ...known } };

  return {
    status: HttpStatus.CONFLICT,
    body: {
      code: ErrorCode.CONSTRAINT_VIOLATION,
      message: 'The request violates a data integrity rule',
      details: { constraint: info.constraint ?? null, sqlState: info.sqlState },
    },
  };
};
