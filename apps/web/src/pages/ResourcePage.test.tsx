import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AvailabilityDto } from '@/api/generated/model';
import { sessionStore } from '@/api/http';
import { auth, availability, booking, resource } from '@/test/fixtures';
import { renderApp } from '@/test/render';
import { server } from '@/test/server';
import { mockBookingEvents } from '@/test/sse';

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

const slot = (local: string) => screen.getByRole('button', { name: new RegExp(`^${local},`) });

async function openResource(current: { value: AvailabilityDto }) {
  sessionStore.signIn(auth());
  const sse = mockBookingEvents();
  let availabilityCalls = 0;
  server.use(
    http.get('/api/resources/r1', () => HttpResponse.json(resource)),
    http.get('/api/resources/r1/availability', () => (availabilityCalls++, HttpResponse.json(current.value))),
  );
  renderApp('/resources/r1');
  await screen.findByTestId('slot-grid');
  return { sse, availabilityCalls: () => availabilityCalls };
}

describe('Resource page: slots and booking', () => {
  // The fixtures are on 2027-01-15; the client re-checks the 30-day horizon before booking.
  beforeEach(() => vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-14T12:00:00Z') }));
  afterEach(() => vi.useRealTimers());

  it('shows every slot with its status; only free ones are clickable', async () => {
    await openResource({ value: availability({ '09:30': { status: 'BOOKED' }, '09:00': { status: 'PAST' }, '10:00': { status: 'BOOKED', mine: true, bookingId: 'b1' } }) });
    expect(slot('09:00')).toBeDisabled();
    expect(slot('09:30')).toHaveAccessibleName('09:30, зайнято');
    expect(slot('10:00')).toHaveAccessibleName('10:00, моє бронювання');
    expect(slot('09:15')).toBeEnabled();
    expect(screen.getByText(/Europe\/Kyiv/)).toBeInTheDocument();
  });

  it('optimistic booking: slots turn "mine" before the server answers, roll back on 409 with a message', async () => {
    await openResource({ value: availability() });
    const answer = deferred<Response>();
    let sent: { body: unknown; key: string | null } | null = null;
    server.use(
      http.post('/api/bookings', async ({ request }) => {
        sent = { body: await request.json(), key: request.headers.get('Idempotency-Key') };
        return answer.promise;
      }),
    );

    await userEvent.click(slot('09:15'));
    await userEvent.click(slot('09:45'));
    expect(screen.getByTestId('selection-summary')).toHaveTextContent('09:15–10:00 · 45 хв');
    await userEvent.click(screen.getByRole('button', { name: 'Забронювати' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText('Назва'), 'Планування');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Забронювати' }));

    // Optimistic: already "mine" while the request is pending
    await waitFor(() => expect(slot('09:15')).toHaveAccessibleName('09:15, моє бронювання'));
    expect(slot('09:45')).toHaveAccessibleName('09:45, моє бронювання');
    expect(slot('10:00')).toHaveAccessibleName('10:00, вільно');
    expect(sent).toMatchObject({
      body: { resourceId: 'r1', startAt: '2027-01-15T07:15:00.000Z', endAt: '2027-01-15T08:00:00.000Z', title: 'Планування' },
      key: expect.stringMatching(/^[0-9a-f-]{36}$/),
    });

    answer.resolve(HttpResponse.json({ code: 'BOOKING_OVERLAP', message: 'taken' }, { status: 409 }));

    expect(await screen.findByText('Цей час щойно зайняли. Оберіть інший')).toBeInTheDocument();
    await waitFor(() => expect(slot('09:15')).toHaveAccessibleName('09:15, вільно'));
  });

  it('a successful booking stays and the availability is refetched', async () => {
    const current = { value: availability() };
    const page = await openResource(current);
    server.use(
      http.post('/api/bookings', () => {
        current.value = availability({ '10:30': { status: 'BOOKED', mine: true, bookingId: 'b9' } });
        return HttpResponse.json(booking({ id: 'b9' }), { status: 201 });
      }),
    );
    const before = page.availabilityCalls();

    await userEvent.click(slot('10:30'));
    await userEvent.click(screen.getByRole('button', { name: 'Забронювати' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText('Назва'), 'Демо');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Забронювати' }));

    expect(await screen.findByText('Заброньовано')).toBeInTheDocument();
    await waitFor(() => expect(page.availabilityCalls()).toBeGreaterThan(before));
    expect(slot('10:30')).toHaveAccessibleName('10:30, моє бронювання');
  });

  it('live update: an SSE event from another user refetches the slots', async () => {
    const current = { value: availability() };
    const page = await openResource(current);
    await waitFor(() => expect(page.sse.connected()).toBe(1));
    await waitFor(() => expect(screen.getByTestId('live-indicator')).toHaveAttribute('data-live', 'true'));

    current.value = availability({ '09:00': { status: 'BOOKED' } });
    page.sse.push({ type: 'created', bookingId: 'x', resourceId: 'r1', startAt: '2027-01-15T07:00:00.000Z', endAt: '2027-01-15T07:15:00.000Z' });

    await waitFor(() => expect(slot('09:00')).toHaveAccessibleName('09:00, зайнято'));
  });
});
