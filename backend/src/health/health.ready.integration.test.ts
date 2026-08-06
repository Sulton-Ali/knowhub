import { type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AppConfigModule } from '../config/app-config.module';
import { validEnvFixture } from '../config/env.schema';
import { routesOutsideV1Prefix } from '../http-routes-outside-v1';
import { IntegrationConfigModule } from '../testing/integration-config.module';
import {
  isContainerRuntimeAvailable,
  startInfraTestContainers,
  type StartedInfraTestContainers,
} from '../testing/infra-containers';
import { MeilisearchHealthIndicator } from './meilisearch.health-indicator';

describe('GET /v1/health/ready (Testcontainers)', () => {
  let app: INestApplication | undefined;
  let infra: StartedInfraTestContainers | undefined;
  let dockerAvailable = false;

  beforeAll(async () => {
    dockerAvailable = await isContainerRuntimeAvailable();
    if (!dockerAvailable) {
      return;
    }

    infra = await startInfraTestContainers();
    Object.assign(process.env, validEnvFixture, infra.env);

    const { AppModule } = await import('../app.module');
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideModule(AppConfigModule)
      .useModule(IntegrationConfigModule.register())
      .compile();

    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('v1', { exclude: [...routesOutsideV1Prefix] });
    await app.init();
  }, 180_000);

  afterAll(async () => {
    await app?.close();
    await infra?.stop();
  });

  it('returns 200 when Postgres, Redis and MinIO are up', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    const response = await request(app!.getHttpServer()).get('/v1/health/ready');

    expect(response.status).toBe(200);
    expect(response.body.status).toBe('ok');
    expect(response.body.info).toMatchObject({
      postgres: { status: 'up' },
      redis: { status: 'up' },
      minio: { status: 'up' },
    });
    // `startInfraTestContainers()` also boots a real Meilisearch — confirms MEILI_URL works.
    expect(response.body.details).toMatchObject({
      meilisearch: { status: 'up' },
    });
  });

  it('returns 200 with Meilisearch reported down (ADR-002 degraded mode)', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    const { AppModule } = await import('../app.module');
    const degradedModuleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideModule(AppConfigModule)
      .useModule(IntegrationConfigModule.register())
      .overrideProvider(MeilisearchHealthIndicator)
      .useValue({
        ping: async () => ({
          meilisearch: { status: 'down', message: 'meilisearch_unreachable' },
        }),
      })
      .compile();

    const degradedApp = degradedModuleRef.createNestApplication();
    degradedApp.setGlobalPrefix('v1', { exclude: [...routesOutsideV1Prefix] });
    await degradedApp.init();

    try {
      const response = await request(degradedApp.getHttpServer()).get('/v1/health/ready');

      expect(response.status).toBe(200);
      expect(response.body.status).toBe('ok');
      expect(response.body.info).toMatchObject({
        postgres: { status: 'up' },
        redis: { status: 'up' },
        minio: { status: 'up' },
      });
      expect(response.body.details).toMatchObject({
        meilisearch: { status: 'down', message: 'meilisearch_unreachable' },
      });
    } finally {
      await degradedApp.close();
    }
  });
});
