import { expect, test } from '@playwright/test';

test('landing page reaches the API through the same-origin /api proxy', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Бронювання ресурсів' })).toBeVisible();
  await expect(page.getByTestId('api-status')).toContainText('API працює');
});

test('SPA fallback serves index.html for client-side routes', async ({ page }) => {
  const res = await page.goto('/some/client/route');
  expect(res?.status()).toBe(200);
  await expect(page.getByRole('heading', { name: 'Бронювання ресурсів' })).toBeVisible();
});

test('API errors through the proxy keep the unified JSON format', async ({ request }) => {
  const res = await request.get('/api/definitely-missing');
  expect(res.status()).toBe(404);
  expect(await res.json()).toMatchObject({ code: 'NOT_FOUND' });
});
