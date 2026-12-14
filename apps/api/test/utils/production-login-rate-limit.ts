/**
 * Import FIRST in a spec (before AppModule): ConfigModule validates the env when app.module is
 * imported, and setup-env.ts relaxes the login limit for the other suites. This restores the
 * production values for one suite; call restore() in afterAll.
 */
const saved = {
  LOGIN_RATE_LIMIT: process.env.LOGIN_RATE_LIMIT,
  LOGIN_RATE_WINDOW_SECONDS: process.env.LOGIN_RATE_WINDOW_SECONDS,
};
process.env.LOGIN_RATE_LIMIT = '5';
process.env.LOGIN_RATE_WINDOW_SECONDS = '60';

export function restoreLoginRateLimitEnv(): void {
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}
