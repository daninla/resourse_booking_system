import { defineConfig, devices } from '@playwright/test';

/**
 * Browser e2e against the running stack (docker compose up → http://localhost:8080).
 * Override with E2E_BASE_URL, e.g. http://localhost:5173 for the Vite dev server.
 */
export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  retries: process.env.CI ? 1 : 0,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:8080',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    // Registration stores the browser's zone as the user's; UTC matches the UTC test resources,
    // so slot labels do not depend on the machine running the tests.
    timezoneId: 'UTC',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
});
