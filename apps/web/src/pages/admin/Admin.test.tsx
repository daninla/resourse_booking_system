import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import type { AuditLogDto, ResourceDto, UtilizationRowDto } from '@/api/generated/model';
import { sessionStore } from '@/api/http';
import { auth, booking, resource, user } from '@/test/fixtures';
import { renderApp } from '@/test/render';
import { server } from '@/test/server';

const admin = { ...user, id: 'a1', email: 'admin@example.com', role: 'ADMIN' as const };
const signInAdmin = () => sessionStore.signIn({ ...auth(), user: admin });
const page = <T,>(items: T[], nextCursor: string | null = null) => HttpResponse.json({ items, nextCursor });

describe('Admin area', () => {
  it('is closed to a USER at the routing level: no admin request is even sent', async () => {
    let adminCalls = 0;
    server.use(http.get('/api/resources', () => (adminCalls++, page([]))));
    sessionStore.signIn(auth());
    renderApp('/admin/resources');
    expect(await screen.findByText('Доступ заборонено')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Адмінка' })).not.toBeInTheDocument();
    expect(adminCalls).toBe(0);
  });

  it('an admin sees the link and lands on resources (inactive ones included)', async () => {
    let params: URLSearchParams | null = null;
    server.use(
      http.get('/api/resources', ({ request }) => {
        params = new URL(request.url).searchParams;
        return page([resource, { ...resource, id: 'r2', name: 'Стара кімната', isActive: false }]);
      }),
    );
    signInAdmin();
    const { router } = renderApp('/admin');
    await waitFor(() => expect(router.state.location.pathname).toBe('/admin/resources'));
    expect(await screen.findAllByTestId('resource-row')).toHaveLength(2);
    expect(screen.getByText('Деактивований')).toBeInTheDocument();
    expect(params!.get('includeInactive')).toBe('true');
    expect(screen.getByRole('link', { name: 'Адмінка' })).toBeInTheDocument();
  });

  describe('resources CRUD', () => {
    it('create: zod validates in the browser, server validation errors land on their field', async () => {
      const created: unknown[] = [];
      server.use(
        http.get('/api/resources', () => page([])),
        http.post('/api/resources', async ({ request }) => {
          created.push(await request.json());
          return HttpResponse.json(
            { code: 'VALIDATION_ERROR', message: 'Validation failed', details: [{ field: 'name', messages: ['name is taken by a test'] }] },
            { status: 400 },
          );
        }),
      );
      signInAdmin();
      renderApp('/admin/resources');
      await userEvent.click(await screen.findByRole('button', { name: /Новий ресурс/ }));
      const dialog = await screen.findByRole('dialog');

      await userEvent.selectOptions(within(dialog).getByLabelText('Початок роботи'), '18:00');
      await userEvent.selectOptions(within(dialog).getByLabelText('Кінець роботи'), '09:00');
      await userEvent.click(within(dialog).getByRole('button', { name: 'Створити' }));
      expect(await within(dialog).findByText('Вкажіть назву')).toBeInTheDocument();
      expect(within(dialog).getByText('Кінець має бути пізніше за початок')).toBeInTheDocument();
      expect(created).toHaveLength(0);

      await userEvent.type(within(dialog).getByLabelText('Назва'), 'Нова');
      await userEvent.selectOptions(within(dialog).getByLabelText('Початок роботи'), '09:00');
      await userEvent.selectOptions(within(dialog).getByLabelText('Кінець роботи'), '18:00');
      await userEvent.click(within(dialog).getByRole('button', { name: 'Створити' }));
      expect(await within(dialog).findByText('name is taken by a test')).toBeInTheDocument();
      expect(created[0]).toMatchObject({ name: 'Нова', type: 'ROOM', workingHours: { start: '09:00', end: '18:00' } });
    });

    it('deactivation asks for confirmation, then PATCHes isActive=false and refetches', async () => {
      let current: ResourceDto = resource;
      const patches: unknown[] = [];
      server.use(
        http.get('/api/resources', () => page([current])),
        http.patch('/api/resources/r1', async ({ request }) => {
          patches.push(await request.json());
          current = { ...current, isActive: false };
          return HttpResponse.json(current);
        }),
        http.get('/api/bookings', () => page([])),
      );
      signInAdmin();
      renderApp('/admin/resources');
      await userEvent.click(await screen.findByRole('button', { name: 'Деактивувати' }));
      const dialog = await screen.findByRole('dialog');
      expect(within(dialog).getByText(/буде скасовано/)).toBeInTheDocument();
      await userEvent.click(within(dialog).getByRole('button', { name: 'Деактивувати' }));
      expect(await screen.findByText('Деактивований')).toBeInTheDocument();
      expect(patches).toEqual([{ isActive: false }]);
    });
  });

  describe('all bookings', () => {
    it('filters come from the URL and go to the API; admin cancel rolls back on error', async () => {
      const requests: URLSearchParams[] = [];
      server.use(
        http.get('/api/resources', () => page([resource])),
        http.get('/api/users', () => page([user])),
        http.get('/api/bookings', ({ request }) => {
          requests.push(new URL(request.url).searchParams);
          return page([booking({ startAt: '2099-01-15T08:00:00.000Z', endAt: '2099-01-15T09:00:00.000Z', user: { id: 'u1', email: 'alice@example.com' } })]);
        }),
        http.post('/api/bookings/b1/cancel', () => HttpResponse.json({ code: 'BOOKING_NOT_ACTIVE', message: 'x' }, { status: 409 })),
      );
      signInAdmin();
      renderApp('/admin/bookings?resourceId=r1&status=ACTIVE&from=2099-01-01&to=2099-01-31');

      const row = await screen.findByTestId('admin-booking-row');
      const p = requests[0];
      expect(p.get('resourceId')).toBe('r1');
      expect(p.get('status')).toBe('ACTIVE');
      expect(p.get('from')).toBe('2098-12-31T22:00:00.000Z'); // local midnight, Kyiv
      expect(p.get('to')).toBe('2099-01-31T22:00:00.000Z'); // "to" day included
      expect(screen.getByLabelText('Ресурс')).toHaveValue('r1');

      await userEvent.click(within(row).getByRole('button', { name: 'Скасувати' }));
      expect(await screen.findByText('Бронювання вже скасовано')).toBeInTheDocument();
      await waitFor(() => expect(screen.getByTestId('admin-booking-row')).toHaveAttribute('data-status', 'ACTIVE'));
    });

    it('changing a filter updates the URL and refetches', async () => {
      const statuses: (string | null)[] = [];
      server.use(
        http.get('/api/resources', () => page([resource])),
        http.get('/api/users', () => page([user])),
        http.get('/api/bookings', ({ request }) => (statuses.push(new URL(request.url).searchParams.get('status')), page([]))),
      );
      signInAdmin();
      const { router } = renderApp('/admin/bookings');
      expect(await screen.findByText('Бронювань за цими фільтрами немає')).toBeInTheDocument();
      await userEvent.selectOptions(screen.getByLabelText('Статус'), 'CANCELLED');
      await waitFor(() => expect(router.state.location.search).toBe('?status=CANCELLED'));
      await waitFor(() => expect(statuses).toContain('CANCELLED'));
    });
  });

  it('report: rows grouped by type with the rank from the API', async () => {
    const row = (name: string, rankInType: number, utilizationPct: number, type: UtilizationRowDto['type'] = 'ROOM'): UtilizationRowDto => ({
      resourceId: name,
      name,
      type,
      isActive: true,
      bookingsCount: 3,
      bookedHours: 4.5,
      availableHours: 9,
      utilizationPct,
      rankInType,
    });
    let query: URLSearchParams | null = null;
    server.use(
      http.get('/api/reports/utilization', ({ request }) => {
        query = new URL(request.url).searchParams;
        return HttpResponse.json({ from: '', to: '', items: [row('A', 1, 50), row('B', 2, 12.5), row('Desk', 1, 80, 'DESK')] });
      }),
    );
    signInAdmin();
    renderApp('/admin/report?from=2027-01-01&to=2027-01-31');
    const rooms = await screen.findByTestId('report-ROOM');
    expect(within(rooms).getAllByTestId('report-row').map((r) => r.textContent)).toEqual([
      expect.stringContaining('#1A'),
      expect.stringContaining('#2B'),
    ]);
    expect(within(screen.getByTestId('report-DESK')).getByText('80%')).toBeInTheDocument();
    expect(query!.get('from')).toBe('2026-12-31T22:00:00.000Z');
    expect(query!.get('to')).toBe('2027-01-31T22:00:00.000Z');
  });

  it('audit log: newest first, actor or "система", filters in the query', async () => {
    const entry = (action: string, actor: AuditLogDto['actor']): AuditLogDto => ({
      id: action,
      action,
      entity: 'booking',
      entityId: '7d0c4c1e-3b0a-4c39-9a52-0d0f6a3c2b11',
      actor,
      payload: { reason: 'RESOURCE_DEACTIVATED' },
      createdAt: '2027-01-15T08:00:00.000Z',
    });
    let action: string | null = null;
    server.use(
      http.get('/api/audit', ({ request }) => {
        action = new URL(request.url).searchParams.get('action');
        return page([entry('booking.cancelled', null), entry('booking.created', { id: 'u1', email: 'alice@example.com' })]);
      }),
    );
    signInAdmin();
    renderApp('/admin/audit?action=booking.cancelled');
    const rows = await screen.findAllByTestId('audit-row');
    expect(rows[0]).toHaveTextContent('система');
    expect(rows[0]).toHaveTextContent('Бронювання скасовано');
    expect(rows[1]).toHaveTextContent('alice@example.com');
    expect(action).toBe('booking.cancelled');
  });
});
