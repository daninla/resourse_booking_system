import { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { AuthUser } from '../common/auth/auth-user';
import { Public } from '../common/auth/public.decorator';
import { Roles } from '../common/auth/roles.decorator';
import { AppException } from '../common/errors/app.exception';
import { RolesGuard } from './roles.guard';

class Handlers {
  open() {}
  @Roles('ADMIN') adminOnly() {}
  @Roles('USER', 'ADMIN') anyRole() {}
  @Public() @Roles('ADMIN') misconfigured() {}
}

const contextFor = (handler: keyof Handlers, user?: AuthUser): ExecutionContext =>
  ({
    getHandler: () => Handlers.prototype[handler],
    getClass: () => Handlers,
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
  }) as unknown as ExecutionContext;

const outcome = (fn: () => unknown): string => {
  try {
    fn();
    return 'OK';
  } catch (error) {
    return error instanceof AppException ? `${error.getStatus()} ${error.code}` : 'Error';
  }
};

describe('RolesGuard', () => {
  const guard = new RolesGuard(new Reflector());
  const user: AuthUser = { id: 'u', role: 'USER' };
  const admin: AuthUser = { id: 'a', role: 'ADMIN' };

  it('lets any authenticated user through routes without @Roles()', () => {
    expect(outcome(() => guard.canActivate(contextFor('open', user)))).toBe('OK');
  });

  it('@Roles("ADMIN"): ADMIN passes, USER gets 403', () => {
    expect(outcome(() => guard.canActivate(contextFor('adminOnly', admin)))).toBe('OK');
    expect(outcome(() => guard.canActivate(contextFor('adminOnly', user)))).toBe('403 FORBIDDEN');
  });

  it('accepts any of several roles', () => {
    expect(outcome(() => guard.canActivate(contextFor('anyRole', user)))).toBe('OK');
  });

  it('401 if no user reached a role-protected route', () => {
    expect(outcome(() => guard.canActivate(contextFor('adminOnly')))).toBe('401 UNAUTHORIZED');
  });

  it('refuses the contradictory @Public() + @Roles() combination loudly', () => {
    expect(outcome(() => guard.canActivate(contextFor('misconfigured', admin)))).toBe('Error');
  });
});
