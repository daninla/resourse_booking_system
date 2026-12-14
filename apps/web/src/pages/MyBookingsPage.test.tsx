import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { sessionStore } from '@/api/http';
import { auth, booking } from '@/test/fixtures';
import { renderApp } from '@/test/render';
import { server } from '@/test/server';

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

describe('My bookings', () => {
  it('lists bookings with resource and local time of the resource', async () => {
    sessionStore.signIn(auth());
    server.use(http.get('/api/bookings/me', () => HttpResponse.json({ items: [booking()], nextCursor: null })));
    renderApp('/bookings');

    expect(await screen.findByText('Планування')).toBeInTheDocument();
    // 08:00Z = 10:00 in Kyiv (winter, UTC+2), shown in the resource zone
    expect(screen.getByText(/10:00–11:00/)).toBeInTheDocument();
  });

  it('optimistic cancel: shows "cancelled" at once, rolls back if the API refuses', async () => {
    sessionStore.signIn(auth());
    const answer = deferred<Response>();
    server.use(
      http.get('/api/bookings/me', () => HttpResponse.json({ items: [booking()], nextCursor: null })),
      http.post('/api/bookings/b1/cancel', () => answer.promise),
    );
    renderApp('/bookings');
    await userEvent.click(await screen.findByRole('button', { name: 'Скасувати' }));

    await waitFor(() => expect(screen.getByTestId('booking-item')).toHaveAttribute('data-status', 'CANCELLED'));

    answer.resolve(
      HttpResponse.json({ code: 'CANCELLATION_TOO_LATE', message: 'too late' }, { status: 422 }),
    );
    expect(await screen.findByText('Скасувати можна не пізніше ніж за 15 хвилин до початку')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('booking-item')).toHaveAttribute('data-status', 'ACTIVE'));
  });

  it('loads the next page when scrolled to the end (cursor)', async () => {
    sessionStore.signIn(auth());
    const cursors: Array<string | null> = [];
    server.use(
      http.get('/api/bookings/me', ({ request }) => {
        const cursor = new URL(request.url).searchParams.get('cursor');
        cursors.push(cursor);
        return HttpResponse.json(
          cursor
            ? { items: [booking({ id: 'b2', title: 'Друга' })], nextCursor: null }
            : { items: [booking({ id: 'b1', title: 'Перша' })], nextCursor: 'c1' },
        );
      }),
    );
    // jsdom has no layout: make every observed element "visible" immediately.
    const original = globalThis.IntersectionObserver;
    globalThis.IntersectionObserver = class {
      constructor(private cb: IntersectionObserverCallback) {}
      observe() {
        this.cb([{ isIntersecting: true } as IntersectionObserverEntry], this as unknown as IntersectionObserver);
      }
      disconnect() {}
      unobserve() {}
      takeRecords() {
        return [];
      }
    } as unknown as typeof IntersectionObserver;
    try {
      renderApp('/bookings');
      expect(await screen.findByText('Друга')).toBeInTheDocument();
      expect(screen.getByText('Перша')).toBeInTheDocument();
      expect(cursors).toEqual([null, 'c1']);
    } finally {
      globalThis.IntersectionObserver = original;
    }
  });
});
