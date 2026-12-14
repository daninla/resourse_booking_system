import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { expect, type APIRequestContext, type Page } from '@playwright/test';

export const PASSWORD = 'correct horse battery staple';

export const uniqueEmail = (prefix: string) => `${prefix}-${randomUUID().slice(0, 8)}@e2e.test`;

/** Registers a user through the API (zone UTC, like the browser in playwright.config) and returns the access token. */
export async function registerViaApi(request: APIRequestContext, email: string): Promise<string> {
  const res = await request.post('/api/auth/register', { data: { email, password: PASSWORD, timezone: 'UTC' } });
  expect(res.status(), await res.text()).toBe(201);
  return (await res.json()).accessToken as string;
}

/**
 * There is no API to grant the admin role (by design), so the test promotes the user straight in
 * the compose database, the same way the README tells reviewers to do it.
 */
function promoteToAdmin(email: string) {
  execFileSync('docker', [
    'compose', 'exec', '-T', 'db',
    'psql', '-U', process.env.POSTGRES_USER ?? 'booking', '-d', process.env.POSTGRES_DB ?? 'booking',
    '-v', 'ON_ERROR_STOP=1', '-c', `UPDATE users SET role = 'ADMIN' WHERE email = '${email}'`,
  ], { cwd: new URL('../../..', import.meta.url).pathname, stdio: 'pipe' });
}

/** A fresh ADMIN: registered, promoted, logged in again (the role is read into the new token). */
export async function createAdmin(request: APIRequestContext): Promise<{ email: string; token: string }> {
  const email = uniqueEmail('admin');
  await registerViaApi(request, email);
  promoteToAdmin(email);
  const login = await request.post('/api/auth/login', { data: { email, password: PASSWORD } });
  expect(login.status()).toBe(200);
  return { email, token: (await login.json()).accessToken as string };
}

/** Creates a fresh resource (open 08:00–20:00 UTC) so tests never share slots. */
export async function createResource(request: APIRequestContext): Promise<{ id: string; name: string }> {
  const { token } = await createAdmin(request);
  const name = `E2E кімната ${randomUUID().slice(0, 6)}`;
  const res = await request.post('/api/resources', {
    headers: { Authorization: `Bearer ${token}` },
    data: { name, type: 'ROOM', capacity: 6, timezone: 'UTC', workingHours: { start: '08:00', end: '20:00' } },
  });
  expect(res.status(), await res.text()).toBe(201);
  return { id: (await res.json()).id as string, name };
}

export async function loginInUi(page: Page, email: string, path = '/resources') {
  await page.goto(path);
  await expect(page).toHaveURL(/\/login$/);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Пароль').fill(PASSWORD);
  await page.getByRole('button', { name: 'Увійти' }).click();
  await expect(page).toHaveURL(new RegExp(`${path.replace(/[/]/g, '\\/')}$`));
}

/** Opens the resource on tomorrow's date (every working slot is still free and bookable). */
export async function openResourceTomorrow(page: Page, resourceId: string) {
  await page.goto(`/resources/${resourceId}`);
  await expect(page.getByTestId('live-indicator')).toHaveAttribute('data-live', 'true');
  await page.getByRole('button', { name: 'Наступний день' }).click();
  await expect(page.getByRole('button', { name: '10:00, вільно' })).toBeVisible();
}
