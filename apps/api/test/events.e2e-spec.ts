import { TZDate } from '@date-fns/tz';
import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { format } from 'date-fns';
import type { AddressInfo } from 'node:net';
import { AppModule } from '../src/app.module';
import { zonedTimeToInstant } from '../src/common/time/zoned-time';
import { PrismaService } from '../src/prisma/prisma.service';
import { configureApp } from '../src/setup-app';
import { resetDb, time } from './utils/db';

const KYIV = 'Europe/Kyiv';
const day = format(new TZDate(Date.now() + 10 * 24 * 3600_000, KYIV), 'yyyy-MM-dd');
const at = (hhmm: string) => zonedTimeToInstant(day, hhmm, KYIV).toISOString();

interface SseFrame {
  event?: string;
  data?: unknown;
}

/**
 * Opens an SSE stream with fetch (like the browser client will) and collects parsed frames.
 * supertest buffers whole responses, so a real listening server is used.
 */
async function openStream(url: string, token?: string) {
  const controller = new AbortController();
  const res = await fetch(url, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    signal: controller.signal,
  });
  const frames: SseFrame[] = [];
  const waiters: Array<() => void> = [];
  if (res.ok && res.body) {
    void (async () => {
      const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = '';
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += value;
          let sep: number;
          while ((sep = buffer.indexOf('\n\n')) >= 0) {
            const raw = buffer.slice(0, sep);
            buffer = buffer.slice(sep + 2);
            const frame: SseFrame = {};
            for (const line of raw.split('\n')) {
              if (line.startsWith('event:')) frame.event = line.slice(6).trim();
              if (line.startsWith('data:')) frame.data = JSON.parse(line.slice(5).trim());
            }
            frames.push(frame);
            waiters.splice(0).forEach((w) => w());
          }
        }
      } catch {
        /* aborted */
      }
    })();
  }
  return {
    res,
    frames,
    close: () => controller.abort(),
    /** Resolves once `n` frames arrived, or rejects after `ms`. */
    async waitFor(n: number, ms = 5000) {
      const deadline = Date.now() + ms;
      while (frames.length < n) {
        if (Date.now() > deadline) throw new Error(`expected ${n} SSE frames, got ${frames.length}`);
        await new Promise<void>((resolve) => {
          waiters.push(resolve);
          setTimeout(resolve, 50);
        });
      }
    },
  };
}

describe('GET /events/bookings (SSE, e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let base: string;
  let token: string;
  let userId: string;
  let roomId: string;
  let otherRoomId: string;
  const streams: Array<{ close: () => void }> = [];

  const api = (method: string, path: string, body?: object) =>
    fetch(`${base}/api${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: body && JSON.stringify(body),
    });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.listen(0, '127.0.0.1');
    base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
    prisma = app.get(PrismaService);

    await resetDb(prisma);
    const user = await prisma.user.create({ data: { email: 'alice@example.com', passwordHash: 'x' } });
    userId = user.id;
    token = await app.get(JwtService).signAsync({ sub: user.id, role: user.role });
    const mk = (name: string) =>
      prisma.resource.create({
        data: { name, type: 'ROOM', capacity: 4, workStart: time('09:00'), workEnd: time('18:00') },
      });
    roomId = (await mk('Room')).id;
    otherRoomId = (await mk('Other')).id;
  });

  afterEach(() => {
    streams.splice(0).forEach((s) => s.close());
  });

  afterAll(async () => {
    await app?.close();
  });

  it('requires authentication', async () => {
    const s = await openStream(`${base}/api/events/bookings`);
    streams.push(s);
    expect(s.res.status).toBe(401);
  });

  it('streams created → rescheduled → cancelled for the subscribed resource only', async () => {
    const s = await openStream(`${base}/api/events/bookings?resourceId=${roomId}`, token);
    streams.push(s);
    expect(s.res.status).toBe(200);
    expect(s.res.headers.get('content-type')).toContain('text/event-stream');

    // Another resource: must not show up in this stream.
    expect((await api('POST', '/bookings', { resourceId: otherRoomId, startAt: at('09:00'), endAt: at('10:00'), title: 'x' })).status).toBe(201);

    const created = (await (await api('POST', '/bookings', { resourceId: roomId, startAt: at('10:00'), endAt: at('11:00'), title: 'x' })).json()) as { id: string };
    expect((await api('PATCH', `/bookings/${created.id}`, { startAt: at('12:00'), endAt: at('13:00') })).status).toBe(200);
    expect((await api('POST', `/bookings/${created.id}/cancel`)).status).toBe(200);

    await s.waitFor(3);
    const bookingFrames = s.frames.filter((f) => f.event === 'booking');
    expect(bookingFrames.map((f) => f.data)).toEqual([
      { type: 'created', bookingId: created.id, resourceId: roomId, startAt: at('10:00'), endAt: at('11:00') },
      {
        type: 'rescheduled',
        bookingId: created.id,
        resourceId: roomId,
        startAt: at('12:00'),
        endAt: at('13:00'),
        previous: { resourceId: roomId, startAt: at('10:00'), endAt: at('11:00') },
      },
      { type: 'cancelled', bookingId: created.id, resourceId: roomId, startAt: at('12:00'), endAt: at('13:00') },
    ]);
    // No author identity in public events
    expect(JSON.stringify(s.frames)).not.toContain(userId);
  });

  it('a rejected request publishes nothing', async () => {
    const s = await openStream(`${base}/api/events/bookings?resourceId=${roomId}`, token);
    streams.push(s);
    expect((await api('POST', '/bookings', { resourceId: roomId, startAt: at('07:00'), endAt: at('08:00'), title: 'x' })).status).toBe(422);
    // Something that does publish, to know the stream is live and nothing came before it
    const ok = (await (await api('POST', '/bookings', { resourceId: roomId, startAt: at('16:00'), endAt: at('17:00'), title: 'x' })).json()) as { id: string };
    await s.waitFor(1);
    expect(s.frames.map((f) => (f.data as { bookingId: string }).bookingId)).toEqual([ok.id]);
  });

  it('a move to another resource reaches subscribers of the old resource too', async () => {
    const s = await openStream(`${base}/api/events/bookings?resourceId=${roomId}`, token);
    streams.push(s);
    const created = (await (await api('POST', '/bookings', { resourceId: roomId, startAt: at('11:00'), endAt: at('12:00'), title: 'x' })).json()) as { id: string };
    expect((await api('PATCH', `/bookings/${created.id}`, { resourceId: otherRoomId, startAt: at('11:00'), endAt: at('12:00') })).status).toBe(200);
    await s.waitFor(2);
    expect(s.frames[1].data).toMatchObject({
      type: 'rescheduled',
      resourceId: otherRoomId,
      previous: { resourceId: roomId, startAt: at('11:00') },
    });
    expect((await api('POST', `/bookings/${created.id}/cancel`)).status).toBe(200);
  });

  it('deactivating a resource streams a cancellation per affected booking', async () => {
    const b = await prisma.booking.create({
      data: { resourceId: otherRoomId, userId, title: 't', startAt: new Date(at('14:00')), endAt: new Date(at('15:00')) },
    });
    await prisma.user.update({ where: { id: userId }, data: { role: 'ADMIN' } });
    const adminToken = await app.get(JwtService).signAsync({ sub: userId, role: 'ADMIN' });

    // Earlier tests also left an active booking on this resource: expect one event per booking.
    const affected = await prisma.booking.findMany({
      where: { resourceId: otherRoomId, status: 'ACTIVE', startAt: { gt: new Date() } },
      select: { id: true },
    });
    expect(affected.map((a) => a.id)).toContain(b.id);

    const s = await openStream(`${base}/api/events/bookings?resourceId=${otherRoomId}`, token);
    streams.push(s);
    const res = await fetch(`${base}/api/resources/${otherRoomId}`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ isActive: false }),
    });
    expect(res.status).toBe(200);
    await s.waitFor(affected.length);
    const events = s.frames.map((f) => f.data as { type: string; bookingId: string; resourceId: string });
    expect(events.map((e) => e.bookingId).sort()).toEqual(affected.map((a) => a.id).sort());
    for (const e of events) expect(e).toMatchObject({ type: 'cancelled', resourceId: otherRoomId });
  });
});
