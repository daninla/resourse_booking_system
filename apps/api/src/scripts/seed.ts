import { randomUUID } from 'node:crypto';
import { TZDate } from '@date-fns/tz';
import { PrismaPg } from '@prisma/adapter-pg';
import { format } from 'date-fns';
import { hashPassword } from '../auth/password';
import { timeOfDayToDate } from '../common/time/time-of-day';
import { zonedTimeToInstant } from '../common/time/zoned-time';
import { PrismaClient } from '../generated/prisma/client';
import type { ResourceType } from '../generated/prisma/enums';

/**
 * Demo / load data: 1 admin, 20 users, 15 resources and ~12k bookings over the last 9 months
 * plus the next 2 weeks, so pagination, indexes and the utilization report have real data.
 *
 *   node dist/scripts/seed.js --if-empty   seed only an empty database (docker compose does this)
 *   node dist/scripts/seed.js --reset      wipe all application data, then seed
 *
 * Bookings respect every rule the API enforces: no overlaps, 15-minute grid, 15 min – 4 h,
 * inside working hours in the resource's own time zone, at most 2 active future bookings per
 * user (so demo users can still book one more), none on a deactivated resource after it was
 * deactivated. Generated with a fixed-seed PRNG, so runs on the same day give the same data.
 */

const PASSWORD = 'password123';
const ADMIN_EMAIL = 'admin@example.com';
const USER_COUNT = 20;
const DAYS_BACK = 270;
const DAYS_AHEAD = 14;
const FUTURE_ACTIVE_PER_USER = 2;
const CHUNK = 2000;

interface ResourceSeed {
  name: string;
  type: ResourceType;
  capacity: number;
  timezone: string;
  hours: [string, string];
  /** Probability that a generated slot is actually booked: makes the utilization ranks differ. */
  busy: number;
  /** Deactivated this many days ago (bookings only before that). */
  deactivatedDaysAgo?: number;
}

const RESOURCES: ResourceSeed[] = [
  { name: 'Переговорна «Говерла»', type: 'ROOM', capacity: 12, timezone: 'Europe/Kyiv', hours: ['08:00', '20:00'], busy: 0.85 },
  { name: 'Переговорна «Дніпро»', type: 'ROOM', capacity: 8, timezone: 'Europe/Kyiv', hours: ['08:00', '20:00'], busy: 0.7 },
  { name: 'Переговорна «Карпати»', type: 'ROOM', capacity: 6, timezone: 'Europe/Kyiv', hours: ['09:00', '18:00'], busy: 0.6 },
  { name: 'Переговорна «Світязь»', type: 'ROOM', capacity: 4, timezone: 'Europe/Kyiv', hours: ['09:00', '18:00'], busy: 0.45 },
  { name: 'Переговорна «Хортиця»', type: 'ROOM', capacity: 20, timezone: 'Europe/Kyiv', hours: ['10:00', '19:00'], busy: 0.3 },
  { name: 'Meeting room London', type: 'ROOM', capacity: 6, timezone: 'Europe/London', hours: ['09:00', '18:00'], busy: 0.55 },
  { name: 'Робоче місце A1', type: 'DESK', capacity: 1, timezone: 'Europe/Kyiv', hours: ['09:00', '18:00'], busy: 0.8 },
  { name: 'Робоче місце A2', type: 'DESK', capacity: 1, timezone: 'Europe/Kyiv', hours: ['09:00', '18:00'], busy: 0.65 },
  { name: 'Робоче місце B1', type: 'DESK', capacity: 1, timezone: 'Europe/Kyiv', hours: ['08:00', '17:00'], busy: 0.5 },
  { name: 'Робоче місце B2', type: 'DESK', capacity: 1, timezone: 'Europe/Kyiv', hours: ['08:00', '17:00'], busy: 0.35 },
  { name: 'Hot desk New York', type: 'DESK', capacity: 1, timezone: 'America/New_York', hours: ['08:00', '17:00'], busy: 0.4 },
  { name: 'Проєктор Epson', type: 'EQUIPMENT', capacity: 1, timezone: 'Europe/Kyiv', hours: ['08:00', '20:00'], busy: 0.5 },
  { name: 'Камера Sony A7', type: 'EQUIPMENT', capacity: 1, timezone: 'Europe/Kyiv', hours: ['09:00', '18:00'], busy: 0.3 },
  { name: 'Ноутбук для гостей', type: 'EQUIPMENT', capacity: 1, timezone: 'Europe/Kyiv', hours: ['09:00', '18:00'], busy: 0.6 },
  { name: 'VR-шолом', type: 'EQUIPMENT', capacity: 1, timezone: 'Europe/Kyiv', hours: ['10:00', '18:00'], busy: 0.4, deactivatedDaysAgo: 20 },
];

const TITLES = ['Планування спринту', 'Стендап', '1:1', 'Ретро', 'Демо для клієнта', 'Співбесіда', 'Фокус-час', 'Воркшоп', 'Код-рев’ю', 'Онбординг'];
const GAPS = [0, 0, 0, 15, 15, 30, 60]; // minutes between bookings
const DURATIONS = [15, 30, 30, 45, 60, 60, 60, 90, 120, 240]; // minutes

/** mulberry32: small deterministic PRNG. */
function prng(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const minutesToHhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const hhmmToMinutes = (s: string) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5));
/** Calendar arithmetic on 'yyyy-MM-dd' (no time zone involved). */
const shiftDay = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

function loadEnv(): void {
  try {
    process.loadEnvFile('../../.env'); // local runs from apps/api; in docker the env is set already
  } catch {
    /* no .env file */
  }
}

async function main(): Promise<void> {
  const args = new Set(process.argv.slice(2));
  loadEnv();
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is not set');
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });

  try {
    const existing = await prisma.user.count();
    if (existing > 0 && !args.has('--reset')) {
      console.log(
        args.has('--if-empty')
          ? `Seed skipped: the database already has ${existing} users.`
          : 'The database is not empty. Run with --reset to wipe it and seed again.',
      );
      return;
    }
    const started = Date.now();
    if (args.has('--reset')) {
      await prisma.$executeRawUnsafe(
        'TRUNCATE audit_logs, idempotency_keys, refresh_tokens, bookings, resources, users RESTART IDENTITY CASCADE',
      );
    }
    const counts = await seed(prisma);
    await prisma.$executeRawUnsafe('ANALYZE users, resources, bookings, audit_logs');
    console.log(
      `Seeded ${counts.users} users, ${counts.resources} resources, ${counts.bookings} bookings ` +
        `(${counts.active} active, ${counts.cancelled} cancelled) in ${((Date.now() - started) / 1000).toFixed(1)} s. ` +
        `Logins: ${ADMIN_EMAIL} / user01@example.com … user${USER_COUNT}@example.com, password "${PASSWORD}".`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

async function seed(prisma: PrismaClient) {
  const rand = prng(20261214);
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)];
  const now = new Date();
  const historyStart = new Date(now.getTime() - (DAYS_BACK + 1) * 86_400_000);

  // One hash for everybody: argon2 is deliberately slow.
  const passwordHash = await hashPassword(PASSWORD);
  const adminId = randomUUID();
  const users = [
    { id: adminId, email: ADMIN_EMAIL, role: 'ADMIN' as const },
    ...Array.from({ length: USER_COUNT }, (_, i) => ({
      id: randomUUID(),
      email: `user${String(i + 1).padStart(2, '0')}@example.com`,
      role: 'USER' as const,
    })),
  ];
  await prisma.user.createMany({
    data: users.map((u, i) => ({
      ...u,
      passwordHash,
      // A few users far from the office, to see the "office time" hints in the UI.
      timezone: i % 7 === 6 ? 'America/New_York' : 'Europe/Kyiv',
      createdAt: historyStart,
    })),
  });
  const userIds = users.slice(1).map((u) => u.id);

  const resources = RESOURCES.map((r) => ({ ...r, id: randomUUID() }));
  await prisma.resource.createMany({
    data: resources.map((r) => ({
      id: r.id,
      name: r.name,
      type: r.type,
      capacity: r.capacity,
      timezone: r.timezone,
      workStart: timeOfDayToDate(r.hours[0]),
      workEnd: timeOfDayToDate(r.hours[1]),
      isActive: r.deactivatedDaysAgo === undefined,
      createdAt: historyStart,
    })),
  });

  const audit: Array<{ actorId: string; action: string; entity: string; entityId: string; payload: object; createdAt: Date }> = [];
  for (const r of resources) {
    audit.push({ actorId: adminId, action: 'resource.created', entity: 'resource', entityId: r.id, payload: { name: r.name, type: r.type }, createdAt: historyStart });
    if (r.deactivatedDaysAgo !== undefined) {
      audit.push({
        actorId: adminId,
        action: 'resource.deactivated',
        entity: 'resource',
        entityId: r.id,
        payload: { cancelledBookings: 0 },
        createdAt: new Date(now.getTime() - r.deactivatedDaysAgo * 86_400_000),
      });
    }
  }

  const futureActive = new Map<string, number>();
  const bookings: Array<{
    resourceId: string;
    userId: string;
    title: string;
    startAt: Date;
    endAt: Date;
    status: 'ACTIVE' | 'CANCELLED';
    cancelledAt: Date | null;
    cancelledBy: string | null;
    createdAt: Date;
    updatedAt: Date;
  }> = [];

  for (const r of resources) {
    const today = format(new TZDate(now.getTime(), r.timezone), 'yyyy-MM-dd');
    const open = hhmmToMinutes(r.hours[0]);
    const close = hhmmToMinutes(r.hours[1]);
    const lastDay = r.deactivatedDaysAgo === undefined ? DAYS_AHEAD : -r.deactivatedDaysAgo - 1;

    for (let offset = -DAYS_BACK; offset <= lastDay; offset++) {
      const day = shiftDay(today, offset);
      // Busier on weekdays (working hours are the same every day, people are not).
      const weekday = new Date(`${day}T12:00:00Z`).getUTCDay();
      const busy = weekday === 0 || weekday === 6 ? r.busy * 0.4 : r.busy;

      let cursor = open;
      for (;;) {
        const start = cursor + pick(GAPS);
        const duration = pick(DURATIONS);
        if (start + duration > close) break;
        cursor = start + duration;
        if (rand() > busy) continue;

        const startAt = zonedTimeToInstant(day, minutesToHhmm(start), r.timezone);
        const endAt = zonedTimeToInstant(day, minutesToHhmm(start + duration), r.timezone);
        const userId = pick(userIds);
        const createdAt = new Date(Math.max(historyStart.getTime(), startAt.getTime() - (1 + rand() * 13) * 86_400_000));
        const cancel = rand() < 0.12;

        if (endAt > now) {
          // Counts towards the per-user limit: keep it below the real one.
          if (cancel) {
            if (startAt <= now) continue;
          } else {
            const n = futureActive.get(userId) ?? 0;
            if (n >= FUTURE_ACTIVE_PER_USER || rand() > 0.15) continue;
            futureActive.set(userId, n + 1);
          }
        }
        const cancelledAt = cancel
          ? new Date(Math.min(now.getTime(), createdAt.getTime() + rand() * (startAt.getTime() - createdAt.getTime())))
          : null;
        bookings.push({
          resourceId: r.id,
          userId,
          title: pick(TITLES),
          startAt,
          endAt,
          status: cancel ? 'CANCELLED' : 'ACTIVE',
          cancelledAt,
          cancelledBy: cancel ? (rand() < 0.85 ? userId : adminId) : null,
          createdAt,
          updatedAt: cancelledAt ?? createdAt,
        });
      }
    }
  }

  for (let i = 0; i < bookings.length; i += CHUNK) {
    await prisma.booking.createMany({ data: bookings.slice(i, i + CHUNK) });
  }
  await prisma.auditLog.createMany({ data: audit });

  const cancelled = bookings.filter((b) => b.status === 'CANCELLED').length;
  return {
    users: users.length,
    resources: resources.length,
    bookings: bookings.length,
    active: bookings.length - cancelled,
    cancelled,
  };
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
