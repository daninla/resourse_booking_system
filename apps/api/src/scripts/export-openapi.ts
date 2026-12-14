import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module';
import { buildOpenApiDocument, configureApp } from '../setup-app';

/**
 * Writes the OpenAPI document to a file without starting the server or touching the database
 * (Prisma connects lazily). The web app generates its typed API client from it with orval.
 *   pnpm --filter api openapi:export   → apps/web/openapi.json
 */
async function main(): Promise<void> {
  const target = resolve(process.argv[2] ?? '../web/openapi.json');
  const app = await NestFactory.create(AppModule, { logger: ['error'] });
  configureApp(app);
  const document = buildOpenApiDocument(app);
  writeFileSync(target, `${JSON.stringify(document, null, 2)}\n`);
  await app.close();
  console.log(`OpenAPI document written to ${target}`);
}

void main();
