import { Controller, Get, INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import type { AuthUser } from '../src/common/auth/auth-user';
import { CurrentUser } from '../src/common/auth/current-user.decorator';
import { Roles } from '../src/common/auth/roles.decorator';
import { PrismaService } from '../src/prisma/prisma.service';
import { configureApp } from '../src/setup-app';
import { resetDb } from './utils/db';

/** Test-only routes: one for any authenticated user, one admin-only (real admin routes come later). */
@Controller('__test/roles')
class RolesProbeController {
  @Get('any')
  any(@CurrentUser() user: AuthUser) {
    return user;
  }

  @Get('admin')
  @Roles('ADMIN')
  admin(@CurrentUser() user: AuthUser) {
    return user;
  }
}

describe('Roles: @Roles() + RolesGuard (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let userToken: string;
  let adminToken: string;
  const http = () => request(app.getHttpServer());
  const password = 'correct horse battery';

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
      controllers: [RolesProbeController],
    }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);

    await resetDb(prisma);
    userToken = (
      await http().post('/api/auth/register').send({ email: 'user@example.com', password }).expect(201)
    ).body.accessToken;

    // Admins cannot self-register: promote in the database (the seed does the same).
    await http().post('/api/auth/register').send({ email: 'admin@example.com', password }).expect(201);
    await prisma.user.update({ where: { email: 'admin@example.com' }, data: { role: 'ADMIN' } });
    adminToken = (
      await http().post('/api/auth/login').send({ email: 'admin@example.com', password }).expect(200)
    ).body.accessToken;
  });

  afterAll(async () => {
    await app?.close();
  });

  const get = (path: string, token?: string) => {
    const req = http().get(`/api/__test/roles/${path}`);
    return token ? req.set('Authorization', `Bearer ${token}`) : req;
  };

  it('routes without @Roles() accept any authenticated user', async () => {
    expect((await get('any', userToken).expect(200)).body.role).toBe('USER');
    expect((await get('any', adminToken).expect(200)).body.role).toBe('ADMIN');
  });

  it('@Roles("ADMIN") → 403 FORBIDDEN for a USER', async () => {
    const res = await get('admin', userToken).expect(403);
    expect(res.body).toEqual({ code: 'FORBIDDEN', message: 'This action requires role: ADMIN' });
  });

  it('@Roles("ADMIN") → 200 for an ADMIN', async () => {
    expect((await get('admin', adminToken).expect(200)).body.role).toBe('ADMIN');
  });

  it('authentication is checked before roles: no token → 401, not 403', async () => {
    const res = await get('admin').expect(401);
    expect(res.body.code).toBe('UNAUTHORIZED');
  });
});
