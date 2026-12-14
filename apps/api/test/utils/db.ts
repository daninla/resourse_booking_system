import type { PrismaService } from '../../src/prisma/prisma.service';

/** Empties every application table (keeps the schema and _prisma_migrations). */
export async function resetDb(prisma: PrismaService): Promise<void> {
  await prisma.$executeRawUnsafe(
    'TRUNCATE audit_logs, idempotency_keys, refresh_tokens, bookings, resources, users RESTART IDENTITY CASCADE',
  );
}

/** 'HH:MM' → Date carried by a Prisma @db.Time column (date part is ignored). */
export const time = (hhmm: string): Date => new Date(`1970-01-01T${hhmm}:00Z`);
