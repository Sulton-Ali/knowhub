import { type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { HealthCheckService } from '@nestjs/terminus';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { validEnvFixture } from '../config/env.schema';
import { routesOutsideV1Prefix } from '../http-routes-outside-v1';
import { HealthController } from './health.controller';
import type { MeilisearchHealthIndicator } from './meilisearch.health-indicator';
import type { MinioHealthIndicator } from './minio.health-indicator';
import type { PostgresHealthIndicator } from './postgres.health-indicator';
import type { RedisHealthIndicator } from './redis.health-indicator';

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

describe('HealthController#ready — Meilisearch probe promise safety', () => {
  it('never surfaces the probe promise as an unhandled rejection, even on the exit path that does not await it', async () => {
    // Reproduces: `MeilisearchHealthIndicator.ping()` rejects (e.g. the client constructor
    // throws synchronously for a malformed host, before its own try/catch) at the same time
    // `HealthCheckService.check()` throws something other than a `ServiceUnavailableException`
    // — the one exit path in `ready()` that never awaits the probe promise.
    const unhandledReasons: unknown[] = [];
    const onUnhandledRejection = (reason: unknown): void => {
      unhandledReasons.push(reason);
    };
    process.on('unhandledRejection', onUnhandledRejection);

    try {
      const meilisearch = {
        ping: () => Promise.reject(new Error('meilisearch client construction failed')),
      } as unknown as MeilisearchHealthIndicator;
      const health = {
        check: () => Promise.reject(new TypeError('unexpected, non-503 failure')),
      } as unknown as HealthCheckService;

      const controller = new HealthController(
        health,
        {} as PostgresHealthIndicator,
        {} as RedisHealthIndicator,
        {} as MinioHealthIndicator,
        meilisearch,
      );

      await expect(controller.ready()).rejects.toThrow('unexpected, non-503 failure');

      // Give Node's rejection tracker a turn: an unhandled rejection on the probe promise
      // would have fired `unhandledRejection` on the process by now.
      await new Promise((resolve) => setTimeout(resolve, 0));
    } finally {
      process.off('unhandledRejection', onUnhandledRejection);
    }

    expect(unhandledReasons).toHaveLength(0);
  });
});
