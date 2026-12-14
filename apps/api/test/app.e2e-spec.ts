import { Body, Controller, INestApplication, Post } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { IsEmail, IsInt, Min } from 'class-validator';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { Public } from '../src/common/auth/public.decorator';
import { configureApp, setupSwagger } from '../src/setup-app';

class EchoDto {
  @IsEmail()
  email: string;

  @IsInt()
  @Min(1)
  capacity: number;
}

/** Test-only endpoint to exercise the global ValidationPipe + error filter. */
@Public()
@Controller('__test')
class EchoController {
  @Post('echo')
  echo(@Body() dto: EchoDto): EchoDto {
    return dto;
  }
}

describe('App pipeline (e2e)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
      controllers: [EchoController],
    }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    setupSwagger(app);
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
  });

  it('GET /api/health → 200', async () => {
    const res = await request(app.getHttpServer()).get('/api/health').expect(200);
    expect(res.body).toMatchObject({ status: 'ok' });
  });

  it('unknown route → 404 in the unified error format', async () => {
    const res = await request(app.getHttpServer()).get('/api/nope').expect(404);
    expect(res.body).toEqual({ code: 'NOT_FOUND', message: expect.any(String) });
  });

  it('invalid DTO → 400 VALIDATION_ERROR with per-field details', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/__test/echo')
      .send({ email: 'not-an-email', capacity: 0, extra: true })
      .expect(400);
    expect(res.body.code).toBe('VALIDATION_ERROR');
    const fields = res.body.details.map((d: { field: string }) => d.field).sort();
    expect(fields).toEqual(['capacity', 'email', 'extra']);
  });

  it('malformed JSON → 400 in the unified error format', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/__test/echo')
      .set('Content-Type', 'application/json')
      .send('{"email":')
      .expect(400);
    expect(res.body).toEqual({ code: 'BAD_REQUEST', message: expect.any(String) });
  });

  it('serves the OpenAPI document', async () => {
    const res = await request(app.getHttpServer()).get('/api/docs/openapi.json').expect(200);
    expect(res.body.paths).toHaveProperty('/api/health');
  });
});

describe('Config validation (e2e)', () => {
  it('refuses to start without JWT_SECRET', async () => {
    const saved = process.env.JWT_SECRET;
    // Empty string (not delete): real env wins over a .env file, and validateEnv treats '' as missing.
    process.env.JWT_SECRET = '';
    try {
      // Fresh module registry so ConfigModule re-reads the environment.
      // ConfigModule.forRoot validates eagerly (at import) or during compile depending on version:
      // either way booting must fail with a message naming JWT_SECRET.
      const boot = async () => {
        let FreshModule!: typeof AppModule;
        jest.isolateModules(() => {
          ({ AppModule: FreshModule } =
            require('../src/app.module') as typeof import('../src/app.module'));
        });
        await Test.createTestingModule({ imports: [FreshModule] }).compile();
      };
      await expect(boot()).rejects.toThrow(/JWT_SECRET/);
    } finally {
      process.env.JWT_SECRET = saved;
    }
  });
});
