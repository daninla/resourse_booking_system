import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AppException } from '../common/errors/app.exception';
import { ErrorCode } from '../common/errors/error-codes';
import type { Env } from '../config/env';
import type { User } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';

/** The raw token only ever exists in the cookie; the database stores its sha256. */
export const hashToken = (token: string): string => createHash('sha256').update(token).digest('hex');
const newRawToken = (): string => randomBytes(32).toString('base64url');

export interface IssuedRefreshToken {
  token: string;
  expiresAt: Date;
}

interface LockedTokenRow {
  id: string;
  user_id: string;
  family_id: string;
  expires_at: Date;
  revoked_at: Date | null;
}

type RotationOutcome =
  | { kind: 'rotated'; user: User; next: IssuedRefreshToken }
  | { kind: 'invalid'; message: string }
  | { kind: 'reused' };

/**
 * Refresh-token rotation with reuse detection.
 *
 * Every login starts a *family*. Each refresh revokes the presented token and issues its
 * successor in the same family. Presenting an already revoked token means someone else holds
 * a copy (theft): the whole family is revoked and every holder must log in again.
 * Strict by design: there is no grace window, so two tabs refreshing with the same token at the
 * same instant also end the session (the frontend makes sure one tab refreshes only once).
 */
@Injectable()
export class RefreshTokensService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  /** Starts a new family (a new session) for a fresh login/registration. */
  async issueForNewSession(userId: string): Promise<IssuedRefreshToken> {
    const { token, expiresAt } = await this.insert(this.prisma, userId, randomUUID());
    return { token, expiresAt };
  }

  async rotate(rawToken: string | undefined): Promise<{ user: User; next: IssuedRefreshToken }> {
    if (!rawToken) throw invalid('Missing refresh token');
    const tokenHash = hashToken(rawToken);

    const outcome = await this.prisma.$transaction(async (tx): Promise<RotationOutcome> => {
      // Row lock: concurrent refreshes with the same token run one after another, so the
      // second one is guaranteed to see the first one's revocation.
      const [row] = await tx.$queryRaw<LockedTokenRow[]>`
        SELECT id, user_id, family_id, expires_at, revoked_at
        FROM refresh_tokens
        WHERE token_hash = ${tokenHash}
        FOR UPDATE`;

      if (!row) return { kind: 'invalid', message: 'Invalid refresh token' };

      if (row.revoked_at) {
        // Committed (not thrown) so the revocation survives: throwing would roll it back.
        await tx.refreshToken.updateMany({
          where: { familyId: row.family_id, revokedAt: null },
          data: { revokedAt: new Date() },
        });
        return { kind: 'reused' };
      }

      if (row.expires_at.getTime() <= Date.now()) {
        return { kind: 'invalid', message: 'Refresh token expired' };
      }

      const { id: successorId, ...next } = await this.insert(tx, row.user_id, row.family_id);
      await tx.refreshToken.update({
        where: { id: row.id },
        data: { revokedAt: new Date(), replacedById: successorId },
      });
      const user = await tx.user.findUniqueOrThrow({ where: { id: row.user_id } });
      return { kind: 'rotated', user, next };
    });

    switch (outcome.kind) {
      case 'rotated':
        return { user: outcome.user, next: outcome.next };
      case 'reused':
        throw new AppException(
          ErrorCode.REFRESH_TOKEN_REUSED,
          'Refresh token was already used; all sessions of this login were revoked',
          HttpStatus.UNAUTHORIZED,
        );
      case 'invalid':
        throw invalid(outcome.message);
    }
  }

  /** Logout: ends the session (family) the presented token belongs to. Idempotent. */
  async revokeSessionOf(rawToken: string | undefined): Promise<void> {
    if (!rawToken) return;
    const token = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: hashToken(rawToken) },
      select: { familyId: true },
    });
    if (!token) return;
    await this.prisma.refreshToken.updateMany({
      where: { familyId: token.familyId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  /** Logout everywhere. */
  async revokeAllForUser(userId: string): Promise<void> {
    await this.prisma.refreshToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  private async insert(
    db: Pick<PrismaService, 'refreshToken'>,
    userId: string,
    familyId: string,
  ): Promise<IssuedRefreshToken & { id: string }> {
    const token = newRawToken();
    const ttlDays = this.config.get('REFRESH_TOKEN_TTL_DAYS', { infer: true });
    const expiresAt = new Date(Date.now() + ttlDays * 24 * 60 * 60 * 1000);
    const { id } = await db.refreshToken.create({
      data: { userId, familyId, tokenHash: hashToken(token), expiresAt },
      select: { id: true },
    });
    return { id, token, expiresAt };
  }
}

const invalid = (message: string) =>
  new AppException(ErrorCode.INVALID_REFRESH_TOKEN, message, HttpStatus.UNAUTHORIZED);
