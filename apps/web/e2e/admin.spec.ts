import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { createAdmin, loginInUi, registerViaApi, uniqueEmail } from './helpers';

const tomorrowAt = (hhmm: string) => `${new Date(Date.now() + 86_400_000).toISOString().slice(0, 10)}T${hhmm}:00.000Z`;

test('a USER cannot open the admin area', async ({ page, request }) => {
  const email = uniqueEmail('user');
  await registerViaApi(request, email);
  await loginInUi(page, email);
  await expect(page.getByRole('link', { name: 'Адмінка' })).toHaveCount(0);
  await page.goto('/admin/bookings');
  await expect(page.getByRole('heading', { name: 'Доступ заборонено' })).toBeVisible();
});

test('admin: create a resource, see its booking, deactivate it (booking cancelled), audit and report', async ({ page, request }) => {
  const admin = await createAdmin(request);
  await loginInUi(page, admin.email);
  await page.getByRole('link', { name: 'Адмінка' }).click();
  await expect(page).toHaveURL(/\/admin\/resources$/);
  const adminNav = page.getByRole('navigation', { name: 'Розділи адмінки' });

  // Create through the form (RHF + zod)
  const name = `E2E адмін ${randomUUID().slice(0, 6)}`;
  await page.getByRole('button', { name: 'Новий ресурс' }).click();
  const form = page.getByRole('dialog');
  await form.getByLabel('Назва').fill(name);
  await form.getByLabel('Часовий пояс офісу').selectOption('UTC');
  await form.getByLabel('Початок роботи').selectOption('08:00');
  await form.getByLabel('Кінець роботи').selectOption('20:00');
  await form.getByRole('button', { name: 'Створити' }).click();
  await expect(page.getByText('Ресурс створено')).toBeVisible();
  await page.getByLabel('Пошук за назвою').fill(name);
  await expect(page).toHaveURL(/q=/);
  const row = page.getByTestId('resource-row').filter({ hasText: name });
  await expect(row).toHaveCount(1);

  // A user books it tomorrow
  const bob = uniqueEmail('bob');
  const bobToken = await registerViaApi(request, bob);
  const list = await request.get(`/api/resources?q=${encodeURIComponent(name)}`, { headers: { Authorization: `Bearer ${bobToken}` } });
  const resourceId = (await list.json()).items[0].id as string;
  const booked = await request.post('/api/bookings', {
    headers: { Authorization: `Bearer ${bobToken}` },
    data: { resourceId, title: 'Bob', startAt: tomorrowAt('10:00'), endAt: tomorrowAt('11:00') },
  });
  expect(booked.status()).toBe(201);

  // All bookings, filtered by that resource (filter kept in the URL)
  await adminNav.getByRole('link', { name: 'Бронювання' }).click();
  await page.getByLabel('Ресурс').selectOption({ label: name });
  await expect(page).toHaveURL(new RegExp(`resourceId=${resourceId}`));
  const bookingRow = page.getByTestId('admin-booking-row');
  await expect(bookingRow).toHaveCount(1);
  await expect(bookingRow).toContainText(bob);
  await expect(bookingRow).toHaveAttribute('data-status', 'ACTIVE');

  // Deactivate → its future booking is cancelled in the same transaction
  await adminNav.getByRole('link', { name: 'Ресурси' }).click();
  await page.getByLabel('Пошук за назвою').fill(name);
  await page.getByTestId('resource-row').filter({ hasText: name }).getByRole('button', { name: 'Деактивувати' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Деактивувати' }).click();
  await expect(page.getByTestId('resource-row').filter({ hasText: name })).toContainText('Деактивований');

  await page.goto(`/admin/bookings?resourceId=${resourceId}`);
  await expect(page.getByTestId('admin-booking-row')).toHaveAttribute('data-status', 'CANCELLED');

  // Audit (other tests write to it in parallel, so filter by action and match the resource id)
  await adminNav.getByRole('link', { name: 'Журнал дій' }).click();
  await page.getByLabel('Дія').selectOption('resource.deactivated');
  await expect(page).toHaveURL(/action=resource.deactivated/);
  await expect(page.getByTestId('audit-row').filter({ hasText: admin.email }).first()).toContainText('Ресурс деактивовано');
  await page.getByLabel('Дія').selectOption('booking.cancelled');
  const cancelled = page.getByTestId('audit-row').filter({ hasText: resourceId });
  await expect(cancelled).toHaveCount(1);
  await expect(cancelled).toContainText(admin.email); // the admin who deactivated is the actor
  await expect(cancelled).toContainText('RESOURCE_DEACTIVATED');

  // Report over tomorrow: the resource is listed with its rank (no active bookings left → 0 %)
  const day = tomorrowAt('00:00').slice(0, 10);
  await page.goto(`/admin/report?from=${day}&to=${day}`);
  const reportRow = page.getByTestId('report-row').filter({ hasText: name });
  await expect(reportRow).toContainText('0%');
  await expect(reportRow).toContainText('деактивований');
});
