import type { Request } from 'express';
import type { UserRole } from '../../generated/prisma/enums';

/** What the access token proves about the caller; attached to the request by JwtAuthGuard. */
export interface AuthUser {
  id: string;
  role: UserRole;
}

export interface AccessTokenPayload {
  sub: string;
  role: UserRole;
}

export type AuthenticatedRequest = Request & { user?: AuthUser };
