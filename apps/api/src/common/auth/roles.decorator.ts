import { SetMetadata } from '@nestjs/common';
import type { UserRole } from '../../generated/prisma/enums';

export const ROLES_KEY = 'roles';

/**
 * Restricts a route (or controller) to the given roles. Routes without @Roles() are open to any
 * authenticated user. Checked by RolesGuard, which runs after JwtAuthGuard.
 */
export const Roles = (...roles: [UserRole, ...UserRole[]]) => SetMetadata(ROLES_KEY, roles);
