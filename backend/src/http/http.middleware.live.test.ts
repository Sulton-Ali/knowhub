import { Controller, Get, Module, Req, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { Request } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { validEnvFixture } from '../config/env.schema';
import { ApiExceptionFilter } from './api-exception.filter';
import { HttpModule } from './http.module';
import { routesOutsideV1Prefix } from '../http-routes-outside-v1';

@Controller('locale-probe')
class LocaleProbeController {
  @Get()
  probe(@Req() req: Request) {
    return { locale: req.locale };
  }
}

@Module({
  imports: [HttpModule],
  controllers: [LocaleProbeController],
})
class LocaleProbeModule {}

describe('HTTP middleware (Accept-Language + X-Request-Id)', () => {
  let app: INestApplication;
  let probeApp: INestApplication;

  beforeAll(async () => {
    Object.assign(process.env, validEnvFixture);

    const { AppModule } = await import('../app.module');
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('v1', { exclude: [...routesOutsideV1Prefix] });
    app.useGlobalFilters(new ApiExceptionFilter());
    await app.init();

    const probeRef = await Test.createTestingModule({ imports: [LocaleProbeModule] }).compile();
    probeApp = probeRef.createNestApplication();
    await probeApp.init();
  });

  afterAll(async () => {
    await probeApp.close();
    await app.close();
  });

  it('still serves GET /auth/ok outside v1', async () => {
    const response = await request(app.getHttpServer()).get('/auth/ok');
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ ok: true });
  });

  it('still serves GET /v1/health/live', async () => {
    const response = await request(app.getHttpServer()).get('/v1/health/live');
    expect(response.status).toBe(200);
  });

  it('echoes X-Request-Id on responses', async () => {
    const response = await request(app.getHttpServer())
      .get('/v1/health/live')
      .set('X-Request-Id', 'trace-abc');

    expect(response.headers['x-request-id']).toBe('trace-abc');
  });

  it('exposes resolved locale on the request', async () => {
    const en = await request(probeApp.getHttpServer())
      .get('/locale-probe')
      .set('Accept-Language', 'en-GB');
    expect(en.body.locale).toBe('en');

    const fallback = await request(probeApp.getHttpServer())
      .get('/locale-probe')
      .set('Accept-Language', 'fr');
    expect(fallback.body.locale).toBe('uz');
  });
});
