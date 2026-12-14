import { expect, test } from '@playwright/test';

test('health endpoint answers through the same-origin /api proxy', async ({ request }) => {
  const res = await request.get('/api/health');
  expect(res.ok()).toBe(true);
});

test('protected routes redirect to the login page', async ({ page }) => {
  await page.goto('/bookings');
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByText('Вхід', { exact: true })).toBeVisible();
});

test('SPA fallback serves index.html for unknown client-side routes', async ({ page }) => {
  const res = await page.goto('/some/client/route');
  expect(res?.status()).toBe(200);
  await expect(page).toHaveURL(/\/login$/);
});

test('API errors through the proxy keep the unified JSON format', async ({ request }) => {
  const res = await request.get('/api/definitely-missing');
  expect(res.status()).toBe(404);
  expect(await res.json()).toMatchObject({ code: 'NOT_FOUND' });
});
