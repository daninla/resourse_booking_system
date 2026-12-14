import { HttpStatus, Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { toErrorResponse } from '../common/errors/all-exceptions.filter';
import { AppException } from '../common/errors/app.exception';
import { ErrorCode } from '../common/errors/error-codes';
import type { Prisma } from '../generated/prisma/client';
import { dbErrorMapper } from '../prisma/db-error.mapper';
import { PrismaService } from '../prisma/prisma.service';

/** How long a key (and its stored response) is remembered. */
export const IDEMPOTENCY_TTL_HOURS = 24;
/** An unfinished claim older than this is considered abandoned (crashed process) and taken over. */
export const IDEMPOTENCY_STALE_SECONDS = 60;
/** Printable ASCII without spaces, like Stripe's; a UUID v4 is the expected value. */
export const IDEMPOTENCY_KEY_PATTERN = /^[\x21-\x7E]{1,255}$/;

export interface StoredResponse {
  status: number;
  body: unknown;
  replayed: boolean;
}

/** The handler of a request that owns the key. `claimId` lets it store its response in its own transaction. */
export type IdempotentHandler = (claimId: string) => Promise<{ status: number; body: unknown }>;

/**
 * Idempotency-Key support (scope: user + key).
 *
 * 1. Claim: INSERT … ON CONFLICT DO NOTHING, committed at once, so concurrent requests with the
 *    same key see each other: exactly one becomes the owner.
 * 2. The owner runs the handler, which stores its success response *in its own transaction*
 *    (see `complete`): the booking and the stored response are committed together or not at all.
 * 3. A 4xx result is stored after the fact (it had no side effects); a 5xx or crash releases the
 *    claim so the client can retry.
 * 4. Others: same key + different request → 422; owner still working → 409; done → the stored
 *    response is replayed with `Idempotent-Replayed: true`.
 */
@Injectable()
export class IdempotencyService {
  constructor(private readonly prisma: PrismaService) {}

  static fingerprint(method: string, route: string, body: unknown): string {
    return createHash('sha256').update(`${method} ${route}\n${stableStringify(body)}`).digest('hex');
  }

  static assertValidKey(key: string): void {
    if (!IDEMPOTENCY_KEY_PATTERN.test(key)) {
      throw new AppException(
        ErrorCode.VALIDATION_ERROR,
        'Validation failed',
        HttpStatus.BAD_REQUEST,
        [{ field: 'Idempotency-Key', messages: ['Idempotency-Key must be 1–255 printable ASCII characters'] }],
      );
    }
  }

  async run(
    scope: { userId: string; key: string; requestHash: string },
    handler: IdempotentHandler,
  ): Promise<StoredResponse> {
    IdempotencyService.assertValidKey(scope.key);
    const claim = await this.claim(scope);
    if (claim.kind === 'stored') return { ...claim.response, replayed: true };

    try {
      const result = await handler(claim.id);
      return { ...result, replayed: false };
    } catch (error) {
      const { status, body } = toErrorResponse(error, [dbErrorMapper]);
      if (status < 500) {
        await this.prisma.idempotencyKey.update({
          where: { id: claim.id },
          data: { statusCode: status, responseBody: toJson(body) },
        });
      } else {
        await this.prisma.idempotencyKey.deleteMany({ where: { id: claim.id, statusCode: null } });
      }
      throw error;
    }
  }

  /** Stores the owner's success response; call inside the transaction that did the work. */
  async complete(tx: Prisma.TransactionClient, claimId: string, status: number, body: unknown): Promise<void> {
    await tx.idempotencyKey.update({ where: { id: claimId }, data: { statusCode: status, responseBody: toJson(body) } });
  }

  private async claim(scope: {
    userId: string;
    key: string;
    requestHash: string;
  }): Promise<{ kind: 'owner'; id: string } | { kind: 'stored'; response: { status: number; body: unknown } }> {
    const { userId, key, requestHash } = scope;
    // An expired record does not block the key any more.
    await this.prisma.$executeRaw`
      DELETE FROM idempotency_keys WHERE user_id = ${userId}::uuid AND key = ${key} AND expires_at <= now()`;

    const [inserted] = await this.prisma.$queryRaw<{ id: string }[]>`
      INSERT INTO idempotency_keys (user_id, key, request_hash, expires_at)
      VALUES (${userId}::uuid, ${key}, ${requestHash}, now() + make_interval(hours => ${IDEMPOTENCY_TTL_HOURS}))
      ON CONFLICT (user_id, key) DO NOTHING
      RETURNING id`;
    if (inserted) return { kind: 'owner', id: inserted.id };

    const existing = await this.prisma.idempotencyKey.findUnique({ where: { userId_key: { userId, key } } });
    if (!existing) throw inProgress(); // vanished between the two statements: released by a failing owner

    if (existing.requestHash !== requestHash) {
      throw new AppException(
        ErrorCode.IDEMPOTENCY_KEY_REUSED,
        'This Idempotency-Key was already used for a different request',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }
    if (existing.statusCode !== null) {
      return { kind: 'stored', response: { status: existing.statusCode, body: existing.responseBody } };
    }

    // Unfinished: take it over only if its owner is evidently dead.
    const [takenOver] = await this.prisma.$queryRaw<{ id: string }[]>`
      UPDATE idempotency_keys SET created_at = now()
       WHERE id = ${existing.id}::uuid AND status_code IS NULL
         AND created_at < now() - make_interval(secs => ${IDEMPOTENCY_STALE_SECONDS})
      RETURNING id`;
    if (takenOver) return { kind: 'owner', id: takenOver.id };
    throw inProgress();
  }
}

function inProgress(): AppException {
  return new AppException(
    ErrorCode.IDEMPOTENCY_IN_PROGRESS,
    'A request with this Idempotency-Key is still being processed; retry later',
    HttpStatus.CONFLICT,
  );
}

/** JSON round-trip: Dates become ISO strings exactly as in the HTTP response. */
function toJson(body: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(body)) as Prisma.InputJsonValue;
}

/** JSON with object keys sorted, so {a,b} and {b,a} fingerprint the same. */
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(',')}}`;
}
