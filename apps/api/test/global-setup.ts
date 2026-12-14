import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { PostgreSqlContainer, StartedPostgreSqlContainer } from '@testcontainers/postgresql';

declare global {
  // Shared with global-teardown.ts (same process).
  var __PG_CONTAINER__: StartedPostgreSqlContainer | undefined;
}

/**
 * Starts a throw-away PostgreSQL (same image as docker compose) and applies the real migrations.
 * Tests run against it, never against mocks or the dev database.
 */
export default async function globalSetup(): Promise<void> {
  // Docker Desktop on macOS without the "default socket" option only exposes ~/.docker/run/docker.sock.
  const desktopSocket = path.join(homedir(), '.docker/run/docker.sock');
  if (!process.env.DOCKER_HOST && !existsSync('/var/run/docker.sock') && existsSync(desktopSocket)) {
    process.env.DOCKER_HOST = `unix://${desktopSocket}`;
  }

  const container = await new PostgreSqlContainer('postgres:16-alpine')
    .withDatabase('booking_test')
    .withUsername('booking')
    .withPassword('booking')
    .start();
  globalThis.__PG_CONTAINER__ = container;

  // Inherited by the test workers, and wins over setup-env.ts (which uses ??=).
  process.env.DATABASE_URL = container.getConnectionUri();

  const apiRoot = path.resolve(__dirname, '..');
  execFileSync(path.join(apiRoot, 'node_modules/.bin/prisma'), ['migrate', 'deploy'], {
    cwd: apiRoot,
    env: process.env,
    stdio: 'pipe',
  });
}
