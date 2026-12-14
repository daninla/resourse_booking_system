// Must stay the first import: sets the production limit (5/min) before AppModule reads the env.
import { restoreLoginRateLimitEnv } from './utils/production-login-rate-limit';

import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';
import { configureApp } from '../src/setup-app';
import { resetDb } from './utils/db';

describe('Auth: login rate limit, 5 per minute per IP + email (e2e)', () => {
  let app: INestApplication;
  const http = () => request(app.getHttpServer());
  const creds = { email: 'carol@example.com', password: 'correct horse battery' };
  let ipCounter = 0;
  /** A fresh client IP per test, so tests do not share buckets (the store lives as long as the app). */
  let ip: string;

  const login = (body: object, fromIp = ip) =>
    http().post('/api/auth/login').set('X-Forwarded-For', fromIp).send(body);
  const wrong = { ...creds, password: 'wrong password!' };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>();
    (app as NestExpressApplication).set('trust proxy', 1); // as in docker, behind nginx
    configureApp(app);
    await app.init();
    const prisma = app.get(PrismaService);
    await resetDb(prisma);
    await http().post('/api/auth/register').send(creds).expect(201);
  });

  afterAll(async () => {
    await app?.close();
    restoreLoginRateLimitEnv();
  });

  beforeEach(() => {
    ip = `203.0.113.${++ipCounter}`;
  });

  it('the 6th attempt within a minute → 429 with Retry-After, in the unified error format', async () => {
    for (let i = 0; i < 5; i++) await login(wrong).expect(401);

    const res = await login(wrong).expect(429);
    expect(res.body).toEqual({
      code: 'TOO_MANY_REQUESTS',
      message: expect.stringMatching(/Too many login attempts/),
      details: { retryAfterSeconds: expect.any(Number) },
    });
    const retryAfter = Number(res.headers['retry-after']);
    expect(retryAfter).toBeGreaterThan(0);
    expect(retryAfter).toBeLessThanOrEqual(60);
  });

  it('once blocked, even the correct password is refused (no oracle for the attacker)', async () => {
    for (let i = 0; i < 5; i++) await login(wrong).expect(401);
    await login(creds).expect(429);
  });

  it('successful logins count as attempts too', async () => {
    for (let i = 0; i < 5; i++) await login(creds).expect(200);
    await login(creds).expect(429);
  });

  it('the e-mail is normalised: case and spaces do not give a fresh budget', async () => {
    const variants = ['carol@example.com', 'CAROL@example.com', ' Carol@Example.com ', 'carol@EXAMPLE.COM', 'carol@example.com'];
    for (const email of variants) await login({ ...wrong, email }).expect(401);
    await login({ ...wrong, email: 'Carol@example.com' }).expect(429);
  });

  it('a blocked e-mail from one IP is still usable from another IP', async () => {
    for (let i = 0; i < 6; i++) await login(wrong);
    await login(wrong).expect(429);
    await login(creds, `${ip}0`).expect(200);
  });

  it('another e-mail from the same IP has its own budget', async () => {
    for (let i = 0; i < 6; i++) await login(wrong);
    await login({ email: 'someone-else@example.com', password: 'whatever!' }).expect(401);
  });

  it('only /auth/login is limited (register and refresh are not)', async () => {
    for (let i = 0; i < 7; i++) {
      await http()
        .post('/api/auth/register')
        .set('X-Forwarded-For', ip)
        .send({ ...creds, email: `reg${i}@example.com` })
        .expect(201);
    }
  });
});
