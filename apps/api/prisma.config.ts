import path from 'node:path';
import { config } from 'dotenv';
import { defineConfig } from 'prisma/config';

// Prisma 7 does not load .env itself. Locally the repo-root .env is used; in docker the
// variables come from the environment and the missing file is simply ignored.
config({ path: path.join(__dirname, '../../.env'), quiet: true });

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
  },
  datasource: {
    // Not env(): `prisma generate` (docker build) must work without a database URL.
    url: process.env.DATABASE_URL,
  },
});
