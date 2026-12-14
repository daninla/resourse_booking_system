import { expect, test } from '@playwright/test';
import { createResource, loginInUi, openResourceTomorrow, PASSWORD, registerViaApi, uniqueEmail } from './helpers';

test('register, book a slot range, see it in my bookings and cancel it', async ({ page, request }) => {
  const resource = await createResource(request);
  const email = uniqueEmail('user');

  await page.goto('/register');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Пароль').fill(PASSWORD);
  await page.getByRole('button', { name: 'Створити акаунт' }).click();
  await expect(page).toHaveURL(/\/resources$/);

  await page.getByPlaceholder(/пошук/i).fill(resource.name);
  await page.getByText(resource.name).click();
  await expect(page.getByRole('heading', { name: resource.name })).toBeVisible();
  await openResourceTomorrow(page, resource.id);

  // Two clicks select 10:00–11:00 (the second click is the last 15-minute slot).
  await page.getByRole('button', { name: '10:00, вільно' }).click();
  await page.getByRole('button', { name: '10:45, вільно' }).click();
  await expect(page.getByTestId('selection-summary')).toContainText('10:00–11:00');

  await page.getByRole('button', { name: 'Забронювати' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Назва').fill('Планування спринту');
  await dialog.getByRole('button', { name: 'Забронювати' }).click();

  await expect(page.getByRole('button', { name: '10:00, моє бронювання' })).toBeVisible();
  await expect(page.getByRole('button', { name: '10:45, моє бронювання' })).toBeVisible();
  await expect(page.getByRole('button', { name: '11:00, вільно' })).toBeVisible();

  await page.getByRole('link', { name: 'Мої бронювання' }).click();
  const item = page.getByTestId('booking-item').filter({ hasText: 'Планування спринту' });
  await expect(item).toHaveAttribute('data-status', 'ACTIVE');
  await expect(item).toContainText('10:00–11:00');

  await item.getByRole('button', { name: 'Скасувати' }).click();
  await expect(item).toHaveAttribute('data-status', 'CANCELLED');
  await expect(item.getByRole('button', { name: 'Скасувати' })).toHaveCount(0);

  // The slots are free again for everyone.
  await openResourceTomorrow(page, resource.id);
  await expect(page.getByRole('button', { name: '10:00, вільно' })).toBeVisible();
});

test('a booking made by another user appears live through SSE', async ({ browser, request }) => {
  const resource = await createResource(request);
  const [alice, bob] = [uniqueEmail('alice'), uniqueEmail('bob')];
  await registerViaApi(request, alice);
  const bobToken = await registerViaApi(request, bob);

  const context = await browser.newContext();
  const page = await context.newPage();
  await loginInUi(page, alice);
  await openResourceTomorrow(page, resource.id);

  // Bob books 14:00–14:30 tomorrow through the API; Alice's grid updates without a reload.
  const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
  const res = await request.post('/api/bookings', {
    headers: { Authorization: `Bearer ${bobToken}` },
    data: { resourceId: resource.id, title: 'Bob', startAt: `${tomorrow}T14:00:00.000Z`, endAt: `${tomorrow}T14:30:00.000Z` },
  });
  expect(res.status(), await res.text()).toBe(201);

  await expect(page.getByRole('button', { name: '14:00, зайнято' })).toBeVisible();
  await expect(page.getByRole('button', { name: '14:15, зайнято' })).toBeVisible();
  await context.close();
});

test('a conflicting booking rolls the optimistic update back and shows an error', async ({ page, request }) => {
  const resource = await createResource(request);
  const [alice, bob] = [uniqueEmail('alice'), uniqueEmail('bob')];
  await registerViaApi(request, alice);
  const bobToken = await registerViaApi(request, bob);

  // Without SSE the grid cannot learn about Bob's booking, so only the server's 409 can stop Alice.
  await page.route('**/api/events/**', (route) => route.abort());
  await loginInUi(page, alice);
  await page.goto(`/resources/${resource.id}`);
  await page.getByRole('button', { name: 'Наступний день' }).click();
  await page.getByRole('button', { name: '16:00, вільно' }).click();
  await expect(page.getByTestId('selection-summary')).toContainText('16:00–16:15');

  // Bob takes the slot while Alice's dialog is open.
  await page.getByRole('button', { name: 'Забронювати' }).click();
  await page.getByRole('dialog').getByLabel('Назва').fill('Моя зустріч');
  const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
  const res = await request.post('/api/bookings', {
    headers: { Authorization: `Bearer ${bobToken}` },
    data: { resourceId: resource.id, title: 'Bob', startAt: `${tomorrow}T16:00:00.000Z`, endAt: `${tomorrow}T16:15:00.000Z` },
  });
  expect(res.status()).toBe(201);
  await page.getByRole('dialog').getByRole('button', { name: 'Забронювати' }).click();

  await expect(page.getByText('Цей час щойно зайняли. Оберіть інший')).toBeVisible();
  await expect(page.getByRole('button', { name: '16:00, зайнято' })).toBeVisible();
});
