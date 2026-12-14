import { dbErrorMapper, extractDbError } from './db-error.mapper';

/** Shapes captured from real Prisma 7 + @prisma/adapter-pg errors (trimmed). */
const exclusionViaModel = {
  code: 'P2039',
  meta: {
    modelName: 'Booking',
    driverAdapterError: {
      cause: {
        originalCode: '23P01',
        originalMessage:
          'conflicting key value violates exclusion constraint "bookings_no_overlap"',
        kind: 'postgres',
      },
    },
  },
};
const exclusionViaRaw = { ...exclusionViaModel, code: 'P2010' };
const uniqueEmail = {
  code: 'P2002',
  meta: {
    driverAdapterError: {
      cause: {
        originalCode: '23505',
        originalMessage: 'duplicate key value violates unique constraint "users_email_key"',
        kind: 'UniqueConstraintViolation',
        constraint: { index: 'users_email_key' },
      },
    },
  },
};
const checkDuration = {
  code: 'P2039',
  meta: {
    driverAdapterError: {
      cause: {
        originalCode: '23514',
        originalMessage:
          'new row for relation "bookings" violates check constraint "bookings_duration"',
      },
    },
  },
};

describe('extractDbError', () => {
  it('reads SQLSTATE and constraint from the message', () => {
    expect(extractDbError(exclusionViaModel)).toEqual({
      sqlState: '23P01',
      constraint: 'bookings_no_overlap',
    });
  });

  it('prefers the constraint reported by the adapter', () => {
    expect(extractDbError(uniqueEmail)?.constraint).toBe('users_email_key');
  });

  it('ignores errors that are not database errors', () => {
    expect(extractDbError(new Error('boom'))).toBeUndefined();
    expect(extractDbError(null)).toBeUndefined();
    expect(extractDbError({ meta: {} })).toBeUndefined();
  });
});

describe('dbErrorMapper', () => {
  it.each([
    ['model API (P2039)', exclusionViaModel],
    ['$executeRaw (P2010)', exclusionViaRaw],
  ])('maps the overlap exclusion via %s to 409 BOOKING_OVERLAP', (_label, error) => {
    expect(dbErrorMapper(error)).toEqual({
      status: 409,
      body: { code: 'BOOKING_OVERLAP', message: expect.any(String) },
    });
  });

  it('maps the e-mail unique index to 409 EMAIL_TAKEN', () => {
    expect(dbErrorMapper(uniqueEmail)).toMatchObject({ status: 409, body: { code: 'EMAIL_TAKEN' } });
  });

  it('maps any other constraint to 409 CONSTRAINT_VIOLATION with details', () => {
    expect(dbErrorMapper(checkDuration)).toEqual({
      status: 409,
      body: {
        code: 'CONSTRAINT_VIOLATION',
        message: expect.any(String),
        details: { constraint: 'bookings_duration', sqlState: '23514' },
      },
    });
  });

  it('leaves non-integrity database errors (e.g. connection) to the 500 fallback', () => {
    const connection = { meta: { driverAdapterError: { cause: { originalCode: '08006' } } } };
    expect(dbErrorMapper(connection)).toBeUndefined();
  });
});
