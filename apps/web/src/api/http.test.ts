import { http, HttpResponse, delay } from 'msw';
import { describe, expect, it } from 'vitest';
import { auth } from '@/test/fixtures';
import { server } from '@/test/server';
import { ApiError, apiFetch, refreshAccessToken, sessionStore } from './http';

/** Protected endpoint that accepts only `validToken`. */
function protectedEndpoint(path: string, validToken: () => string) {
  const seen: Array<string | null> = [];
  server.use(
    http.get(path, ({ request }) => {
      const header = request.headers.get('Authorization');
      seen.push(header);
      return header === `Bearer ${validToken()}`
        ? HttpResponse.json({ ok: path })
        : HttpResponse.json({ code: 'UNAUTHORIZED', message: 'Access token expired' }, { status: 401 });
    }),
  );
  return seen;
}

describe('apiFetch: access token + refresh', () => {
  it('sends the access token', async () => {
    sessionStore.signIn(auth('t1'));
    const seen = protectedEndpoint('/api/a', () => 't1');
    await expect(apiFetch('/api/a')).resolves.toEqual({ ok: '/api/a' });
    expect(seen).toEqual(['Bearer t1']);
  });

  it('three parallel 401s → exactly ONE refresh, then every request is retried with the new token', async () => {
    sessionStore.signIn(auth('expired'));
    let refreshCalls = 0;
    server.use(
      http.post('/api/auth/refresh', async () => {
        refreshCalls++;
        await delay(30); // keep it in flight while the other 401s arrive
        return HttpResponse.json(auth('fresh'));
      }),
    );
    const seenA = protectedEndpoint('/api/a', () => 'fresh');
    const seenB = protectedEndpoint('/api/b', () => 'fresh');
    const seenC = protectedEndpoint('/api/c', () => 'fresh');

    const results = await Promise.all([apiFetch('/api/a'), apiFetch('/api/b'), apiFetch('/api/c')]);

    expect(results).toEqual([{ ok: '/api/a' }, { ok: '/api/b' }, { ok: '/api/c' }]);
    expect(refreshCalls).toBe(1);
    for (const seen of [seenA, seenB, seenC]) expect(seen).toEqual(['Bearer expired', 'Bearer fresh']);
    expect(sessionStore.accessToken()).toBe('fresh');
  });

  it('a 401 that arrives after another request already refreshed reuses the new token (no second refresh)', async () => {
    sessionStore.signIn(auth('old'));
    let refreshCalls = 0;
    server.use(http.post('/api/auth/refresh', () => (refreshCalls++, HttpResponse.json(auth('new')))));
    protectedEndpoint('/api/fast', () => 'new');
    // Slow endpoint: its 401 comes back only after /api/fast has refreshed.
    server.use(
      http.get('/api/slow', async ({ request }) => {
        if (request.headers.get('Authorization') === 'Bearer new') return HttpResponse.json({ ok: 'slow' });
        await delay(50);
        return HttpResponse.json({ code: 'UNAUTHORIZED', message: 'x' }, { status: 401 });
      }),
    );

    const slow = apiFetch('/api/slow');
    await apiFetch('/api/fast');
    await expect(slow).resolves.toEqual({ ok: 'slow' });
    expect(refreshCalls).toBe(1);
  });

  it('refresh rejected → signed out once, original 401 surfaces, no retry loop', async () => {
    sessionStore.signIn(auth('expired'));
    let refreshCalls = 0;
    server.use(
      http.post('/api/auth/refresh', () => {
        refreshCalls++;
        return HttpResponse.json({ code: 'REFRESH_TOKEN_REUSED', message: 'x' }, { status: 401 });
      }),
    );
    const seen = protectedEndpoint('/api/a', () => 'never');

    const results = await Promise.allSettled([apiFetch('/api/a'), apiFetch('/api/a')]);
    for (const r of results) {
      expect(r.status).toBe('rejected');
      expect((r as PromiseRejectedResult).reason).toBeInstanceOf(ApiError);
      expect(((r as PromiseRejectedResult).reason as ApiError).status).toBe(401);
    }
    expect(refreshCalls).toBe(1);
    expect(seen).toHaveLength(2); // each request sent once, never retried without a token
    expect(sessionStore.get()).toEqual({ status: 'anonymous' });
  });

  it('a 401 from login means bad credentials: no refresh attempt', async () => {
    let refreshCalls = 0;
    server.use(
      http.post('/api/auth/refresh', () => (refreshCalls++, HttpResponse.json(auth()))),
      http.post('/api/auth/login', () =>
        HttpResponse.json({ code: 'INVALID_CREDENTIALS', message: 'Invalid email or password' }, { status: 401 }),
      ),
    );
    await expect(apiFetch('/api/auth/login', { method: 'POST' })).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
    expect(refreshCalls).toBe(0);
  });

  it('refreshAccessToken() is single-flight on its own as well', async () => {
    let refreshCalls = 0;
    server.use(
      http.post('/api/auth/refresh', async () => {
        refreshCalls++;
        await delay(10);
        return HttpResponse.json(auth('t'));
      }),
    );
    const tokens = await Promise.all([refreshAccessToken(), refreshAccessToken(), refreshAccessToken()]);
    expect(tokens).toEqual(['t', 't', 't']);
    expect(refreshCalls).toBe(1);
  });

  it('maps error bodies to ApiError(code, message, details)', async () => {
    server.use(
      http.get('/api/x', () =>
        HttpResponse.json({ code: 'BOOKING_OVERLAP', message: 'taken', details: { a: 1 } }, { status: 409 }),
      ),
    );
    await expect(apiFetch('/api/x')).rejects.toMatchObject({ status: 409, code: 'BOOKING_OVERLAP', details: { a: 1 } });
  });
});
