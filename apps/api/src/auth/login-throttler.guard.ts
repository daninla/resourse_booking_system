import { ExecutionContext, HttpStatus, Injectable } from '@nestjs/common';
import { ThrottlerGuard, ThrottlerLimitDetail } from '@nestjs/throttler';
import { AppException } from '../common/errors/app.exception';
import { ErrorCode } from '../common/errors/error-codes';

/**
 * Brute-force protection for POST /auth/login: N attempts per (client IP + e-mail) per window.
 *
 * Keyed on both so that one attacker cannot lock a victim out from everywhere (IP is part of the
 * key) and one office NAT does not share a single budget (e-mail is part of the key).
 * Storage is in-memory: correct for the single API instance here; several instances would need a
 * shared store (e.g. Redis).
 */
@Injectable()
export class LoginThrottlerGuard extends ThrottlerGuard {
  protected override async getTracker(req: Record<string, any>): Promise<string> {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    // req.ip honours `trust proxy` (TRUST_PROXY_HOPS): the real client behind nginx.
    return `${req.ip}|${email}`;
  }

  protected override async throwThrottlingException(
    _context: ExecutionContext,
    detail: ThrottlerLimitDetail,
  ): Promise<void> {
    const retryAfterSeconds = Math.max(1, Math.ceil(detail.timeToBlockExpire));
    throw new AppException(
      ErrorCode.TOO_MANY_REQUESTS,
      `Too many login attempts. Try again in ${retryAfterSeconds} s.`,
      HttpStatus.TOO_MANY_REQUESTS,
      { retryAfterSeconds },
    );
  }
}
