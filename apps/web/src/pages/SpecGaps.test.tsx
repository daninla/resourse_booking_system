import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sessionStore } from '@/api/http';
import { auth, availability, resource, user } from '@/test/fixtures';
import { renderApp } from '@/test/render';
import { server } from '@/test/server';
import { mockBookingEvents } from '@/test/sse';

describe('Resources list: filters in the URL', () => {
  it('reads type and q from the URL, writes the debounced search back', async () => {
    const seen: string[] = [];
    server.use(
      http.get('/api/resources', ({ request }) => {
        const p = new URL(request.url).searchParams;
        seen.push(`${p.get('type')}|${p.get('q')}`);
        return HttpResponse.json({ items: [resource], nextCursor: null });
      }),
    );
    sessionStore.signIn(auth());
    const { router } = renderApp('/resources?type=DESK&q=дн');
    await screen.findByText(resource.name);
    expect(seen[0]).toBe('DESK|дн');
    expect(screen.getByLabelText('Пошук за назвою')).toHaveValue('дн');
    expect(screen.getByRole('button', { name: 'Робоче місце' })).toHaveAttribute('aria-pressed', 'true');

    await userEvent.type(screen.getByLabelText('Пошук за назвою'), 'іпро');
    await waitFor(() => expect(new URLSearchParams(router.state.location.search).get('q')).toBe('дніпро'));
    await waitFor(() => expect(seen).toContain('DESK|дніпро'));
    // Debounced: not one request per keystroke.
    expect(seen.filter((s) => s.startsWith('DESK|дні')).length).toBeLessThanOrEqual(2);
  });
});

describe('Time zones in the UI', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-14T12:00:00Z') }));
  afterEach(() => vi.useRealTimers());

  it("slots show the user's time with the office time as a hint when they differ", async () => {
    sessionStore.signIn({ ...auth(), user: { ...user, timezone: 'America/New_York' } });
    mockBookingEvents();
    server.use(
      http.get('/api/resources/r1', () => HttpResponse.json(resource)),
      http.get('/api/resources/r1/availability', () => HttpResponse.json(availability())),
    );
    renderApp('/resources/r1');
    await screen.findByTestId('slot-grid');
    // 09:00 Kyiv (UTC+2) = 02:00 New York (UTC-5)
    expect(screen.getByRole('button', { name: '02:00, вільно (офіс 09:00)' })).toBeInTheDocument();
    expect(screen.getByTestId('tz-note')).toHaveTextContent('America/New_York');
  });
});

describe('Server errors next to fields', () => {
  it('EMAIL_TAKEN on registration is shown under the email field', async () => {
    server.use(
      http.post('/api/auth/register', () => HttpResponse.json({ code: 'EMAIL_TAKEN', message: 'taken' }, { status: 409 })),
    );
    sessionStore.signOut();
    renderApp('/register');
    await userEvent.type(screen.getByLabelText('Email'), 'alice@example.com');
    await userEvent.type(screen.getByLabelText('Пароль'), 'long enough password');
    await userEvent.click(screen.getByRole('button', { name: 'Створити акаунт' }));
    expect(await screen.findByText('Цей email уже зареєстровано')).toBeInTheDocument();
    expect(screen.getByLabelText('Email')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});

describe('Global error boundary', () => {
  it('a crashing page shows the fallback instead of a blank screen', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    sessionStore.signIn(auth());
    mockBookingEvents();
    // Malformed data (no workingHours) makes the page throw while rendering.
    server.use(http.get('/api/resources/r1', () => HttpResponse.json({ ...resource, workingHours: undefined })));
    renderApp('/resources/r1');
    expect(await screen.findByText('Щось пішло не так')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Оновити сторінку' })).toBeInTheDocument();
  });
});

describe('Logout', () => {
  it('goes to /login without a return path for the next user', async () => {
    server.use(
      http.post('/api/auth/logout', () => new HttpResponse(null, { status: 204 })),
      http.get('/api/bookings/me', () => HttpResponse.json({ items: [], nextCursor: null })),
    );
    sessionStore.signIn(auth());
    const { router } = renderApp('/bookings');
    await userEvent.click(await screen.findByRole('button', { name: 'Вийти' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'));
    expect(router.state.location.state).toBeNull();
  });
});
