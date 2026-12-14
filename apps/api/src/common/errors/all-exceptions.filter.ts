import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Response } from 'express';
import { AppException } from './app.exception';
import { codeForStatus, ErrorCode } from './error-codes';

export interface ErrorBody {
  code: string;
  message: string;
  details?: unknown;
}

export interface MappedError {
  status: number;
  body: ErrorBody;
}

/**
 * Translates errors that are not HttpExceptions (e.g. database errors) into a MappedError.
 * Returns undefined when the error is not recognised. The database module registers one in step 2
 * so that constraint violations become 409 instead of 500.
 */
export type ErrorMapper = (exception: unknown) => MappedError | undefined;

export function toErrorResponse(exception: unknown, mappers: ErrorMapper[] = []): MappedError {
  if (exception instanceof AppException) {
    const body: ErrorBody = { code: exception.code, message: exception.message };
    if (exception.details !== undefined) body.details = exception.details;
    return { status: exception.getStatus(), body };
  }

  if (exception instanceof HttpException) {
    const status = exception.getStatus();
    return { status, body: { code: codeForStatus(status), message: httpMessage(exception) } };
  }

  // Express/body-parser errors (malformed JSON, payload too large) carry `status` + `type`.
  if (isBodyParserError(exception)) {
    const message =
      exception.type === 'entity.parse.failed' ? 'Malformed JSON body' : exception.message;
    return { status: exception.status, body: { code: codeForStatus(exception.status), message } };
  }

  for (const mapper of mappers) {
    const mapped = mapper(exception);
    if (mapped) return mapped;
  }

  return {
    status: HttpStatus.INTERNAL_SERVER_ERROR,
    body: { code: ErrorCode.INTERNAL_ERROR, message: 'Internal server error' },
  };
}

function httpMessage(exception: HttpException): string {
  const response = exception.getResponse();
  if (typeof response === 'string') return response;
  if (response && typeof response === 'object' && 'message' in response) {
    const { message } = response as { message: unknown };
    if (Array.isArray(message)) return message.join('; ');
    if (typeof message === 'string') return message;
  }
  return exception.message;
}

function isBodyParserError(e: unknown): e is { status: number; type: string; message: string } {
  return (
    typeof e === 'object' &&
    e !== null &&
    typeof (e as { status?: unknown }).status === 'number' &&
    typeof (e as { type?: unknown }).type === 'string' &&
    (e as { status: number }).status >= 400 &&
    (e as { status: number }).status < 500
  );
}

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  constructor(private readonly mappers: ErrorMapper[] = []) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<Response>();
    const { status, body } = toErrorResponse(exception, this.mappers);

    if (status >= 500) {
      this.logger.error(exception instanceof Error ? exception.stack : String(exception));
    }

    // e.g. an SSE stream that already started: nothing sensible to send any more.
    if (response.headersSent) return;
    response.status(status).json(body);
  }
}
