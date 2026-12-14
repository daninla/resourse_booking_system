import type { CookieOptions, Request, Response } from 'express';
import { API_PREFIX } from '../config/constants';

export const REFRESH_COOKIE = 'refresh_token';

/**
 * httpOnly: unreadable by JS (XSS cannot steal it).
 * Secure + SameSite=Strict: HTTPS only (browsers treat http://localhost as secure), never sent
 * on cross-site requests, which also rules out CSRF on the refresh/logout endpoints.
 * Path: only sent to the auth endpoints, not with every API call.
 */
const baseOptions: CookieOptions = {
  httpOnly: true,
  secure: true,
  sameSite: 'strict',
  path: `/${API_PREFIX}/auth`,
};

export function setRefreshCookie(res: Response, token: string, expiresAt: Date): void {
  res.cookie(REFRESH_COOKIE, token, {
    ...baseOptions,
    maxAge: Math.max(0, expiresAt.getTime() - Date.now()),
  });
}

export function clearRefreshCookie(res: Response): void {
  res.clearCookie(REFRESH_COOKIE, baseOptions);
}

export function readRefreshCookie(req: Request): string | undefined {
  const value = (req.cookies as Record<string, unknown> | undefined)?.[REFRESH_COOKIE];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}
