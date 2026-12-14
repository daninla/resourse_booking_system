import type { AuthResponseDto, UserDto } from './generated/model';

/** Error body of the API: `{ code, message, details? }`. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export type Session = { status: 'loading' } | { status: 'anonymous' } | { status: 'authenticated'; user: UserDto };

/**
 * The access token lives in memory only (never localStorage: XSS could read it). The refresh
 * token is an HttpOnly cookie the browser sends to /api/auth itself.
 */
let accessToken: string | null = null;
let session: Session = { status: 'loading' };
const listeners = new Set<() => void>();

export const sessionStore = {
  get: (): Session => session,
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  /** After login / register / refresh. */
  signIn(auth: AuthResponseDto): void {
    accessToken = auth.accessToken;
    setSession({ status: 'authenticated', user: auth.user });
  },
  signOut(): void {
    accessToken = null;
    setSession({ status: 'anonymous' });
  },
  accessToken: (): string | null => accessToken,
};

function setSession(next: Session): void {
  session = next;
  listeners.forEach((l) => l());
}

/** Endpoints whose 401 means "bad credentials / bad cookie", never "refresh and retry". */
const NO_REFRESH = ['/api/auth/login', '/api/auth/register', '/api/auth/refresh', '/api/auth/logout'];

let refreshInFlight: Promise<string | null> | null = null;

/**
 * Exchanges the refresh cookie for a new access token. Single-flight: however many requests hit
 * 401 at once, only one POST /auth/refresh is sent and they all await it. The refresh token
 * rotates on every use and re-using an old one revokes the session, so two refreshes in parallel
 * (even from two tabs, hence the Web Lock) would log the user out.
 */
export function refreshAccessToken(): Promise<string | null> {
  refreshInFlight ??= withCrossTabLock(doRefresh).finally(() => {
    refreshInFlight = null;
  });
  return refreshInFlight;
}

async function doRefresh(): Promise<string | null> {
  try {
    const res = await fetch('/api/auth/refresh', { method: 'POST', credentials: 'same-origin' });
    if (!res.ok) {
      sessionStore.signOut();
      return null;
    }
    sessionStore.signIn((await res.json()) as AuthResponseDto);
    return accessToken;
  } catch {
    // Network failure: keep the session, the next request will try again.
    return null;
  }
}

function withCrossTabLock<T>(fn: () => Promise<T>): Promise<T> {
  const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
  return locks ? locks.request('booking-auth-refresh', fn) : fn();
}

function send(url: string, options: RequestInit, token: string | null): Promise<Response> {
  const headers = new Headers(options.headers);
  if (token) headers.set('Authorization', `Bearer ${token}`);
  return fetch(url, { ...options, headers, credentials: 'same-origin' });
}

async function toApiError(res: Response): Promise<ApiError> {
  const body = (await res.json().catch(() => null)) as { code?: string; message?: string; details?: unknown } | null;
  return new ApiError(res.status, body?.code ?? 'HTTP_ERROR', body?.message ?? res.statusText, body?.details);
}

/**
 * Mutator used by every generated API function (orval). Adds the access token; on 401 refreshes
 * once and retries the request once with the new token. Throws ApiError for non-2xx.
 */
export async function apiFetch<T>(url: string, options: RequestInit = {}): Promise<T> {
  const usedToken = accessToken;
  let res = await send(url, options, usedToken);

  if (res.status === 401 && !NO_REFRESH.some((p) => url.startsWith(p))) {
    // Another request may already have refreshed while this one was in flight.
    const token = accessToken && accessToken !== usedToken ? accessToken : await refreshAccessToken();
    if (token) res = await send(url, options, token);
  }

  if (!res.ok) throw await toApiError(res);
  if (res.status === 204 || res.headers.get('content-length') === '0') return undefined as T;
  return (await res.json()) as T;
}
