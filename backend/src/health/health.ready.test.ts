import { type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { validEnvFixture } from '../config/env.schema';
import { routesOutsideV1Prefix } from '../http-routes-outside-v1';

describe('GET /v1/health/ready', () => {
  let app: INestApplication;
  const envKeys = ['DATABASE_URL', 'REDIS_URL', 'S3_ENDPOINT'] as const;
  const savedEnv: Partial<Record<(typeof envKeys)[number], string | undefined>> = {};

  beforeAll(async () => {
    for (const key of envKeys) {
      savedEnv[key] = process.env[key];
    }

    Object.assign(process.env, {
      ...validEnvFixture,
      DATABASE_URL: 'postgresql://knowhub:knowhub@127.0.0.1:1/knowhub',
      REDIS_URL: 'redis://127.0.0.1:1',
      S3_ENDPOINT: 'http://127.0.0.1:1',
    });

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
    for (const key of envKeys) {
      const value = savedEnv[key];
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  });

  it('returns 503 when dependencies are unreachable', async () => {
    const started = Date.now();
    const response = await request(app.getHttpServer()).get('/v1/health/ready');
    const elapsed = Date.now() - started;

    expect(elapsed).toBeLessThan(15_000);
    expect(response.status).toBe(503);
    expect(response.body.status).toBe('error');
    expect(response.body.error).toMatchObject({
      postgres: { status: 'down', message: 'postgres_unreachable' },
      redis: { status: 'down', message: 'redis_unreachable' },
      minio: { status: 'down', message: 'minio_unreachable' },
    });
    // ADR-002 — Meilisearch never joins the pass/fail aggregate, even when down.
    expect(response.body.error).not.toHaveProperty('meilisearch');
    expect(response.body.details).toHaveProperty('meilisearch');
  });

  it('still returns 200 on /v1/health/live', async () => {
    const response = await request(app.getHttpServer()).get('/v1/health/live');

    expect(response.status).toBe(200);
    expect(response.body.status).toBe('ok');
  });
});
