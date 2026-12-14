import { ForbiddenException, HttpStatus, NotFoundException } from '@nestjs/common';
import { toErrorResponse } from './all-exceptions.filter';
import { AppException } from './app.exception';

describe('toErrorResponse', () => {
  it('keeps code, message and details of an AppException', () => {
    const e = new AppException('BOOKING_OVERLAP', 'Slot taken', HttpStatus.CONFLICT, { id: 1 });
    expect(toErrorResponse(e)).toEqual({
      status: 409,
      body: { code: 'BOOKING_OVERLAP', message: 'Slot taken', details: { id: 1 } },
    });
  });

  it('omits details when there are none', () => {
    const { body } = toErrorResponse(new AppException('X', 'y'));
    expect(body).not.toHaveProperty('details');
  });

  it('derives a code from the status of a plain HttpException', () => {
    expect(toErrorResponse(new NotFoundException('Cannot GET /nope'))).toEqual({
      status: 404,
      body: { code: 'NOT_FOUND', message: 'Cannot GET /nope' },
    });
    expect(toErrorResponse(new ForbiddenException()).body.code).toBe('FORBIDDEN');
  });

  it('maps body-parser errors to 400', () => {
    const e = Object.assign(new Error('Unexpected token'), {
      status: 400,
      type: 'entity.parse.failed',
    });
    expect(toErrorResponse(e)).toEqual({
      status: 400,
      body: { code: 'BAD_REQUEST', message: 'Malformed JSON body' },
    });
  });

  it('uses registered mappers before falling back to 500', () => {
    const dbError = { kind: 'unique' };
    const mapped = toErrorResponse(dbError, [
      (e) =>
        (e as typeof dbError).kind === 'unique'
          ? { status: 409, body: { code: 'CONFLICT', message: 'dup' } }
          : undefined,
    ]);
    expect(mapped.status).toBe(409);
  });

  it('hides internals of unknown errors behind a 500', () => {
    expect(toErrorResponse(new Error('secret stack info'))).toEqual({
      status: 500,
      body: { code: 'INTERNAL_ERROR', message: 'Internal server error' },
    });
  });
});
