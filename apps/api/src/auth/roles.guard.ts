import { CanActivate, ExecutionContext, HttpStatus, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { AuthenticatedRequest } from '../common/auth/auth-user';
import { IS_PUBLIC_KEY } from '../common/auth/public.decorator';
import { ROLES_KEY } from '../common/auth/roles.decorator';
import { AppException } from '../common/errors/app.exception';
import { ErrorCode } from '../common/errors/error-codes';
import type { UserRole } from '../generated/prisma/enums';

/** Global guard, registered after JwtAuthGuard: authentication (401) is decided before roles (403). */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const targets = [context.getHandler(), context.getClass()];
    const required = this.reflector.getAllAndOverride<UserRole[] | undefined>(ROLES_KEY, targets);
    if (!required?.length) return true;
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, targets)) {
      throw new Error('@Roles() on a @Public() route makes no sense');
    }

    const user = context.switchToHttp().getRequest<AuthenticatedRequest>().user;
    if (!user) {
      throw new AppException(ErrorCode.UNAUTHORIZED, 'Authentication required', HttpStatus.UNAUTHORIZED);
    }
    if (!required.includes(user.role)) {
      throw new AppException(
        ErrorCode.FORBIDDEN,
        `This action requires role: ${required.join(' or ')}`,
        HttpStatus.FORBIDDEN,
      );
    }
    return true;
  }
}
