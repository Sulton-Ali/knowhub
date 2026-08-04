import { type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { validEnvFixture } from '../config/env.schema';
import { routesOutsideV1Prefix } from '../http-routes-outside-v1';

describe('GET /v1/health/live', () => {
  let app: INestApplication;

  beforeAll(async () => {
    Object.assign(process.env, validEnvFixture);

    const { AppModule } = await import('../app.module');
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('v1', { exclude: [...routesOutsideV1Prefix] });
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('returns 200 without authentication', async () => {
    const response = await request(app.getHttpServer()).get('/v1/health/live');

    expect(response.status).toBe(200);
    expect(response.body.status).toBe('ok');
  });
});
