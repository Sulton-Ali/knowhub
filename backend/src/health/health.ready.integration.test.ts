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

  it('returns 200 when the real Meilisearch client cannot reach a closed port (ADR-002 degraded mode)', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    // No mocking: the real `meilisearch` client, the real MeilisearchHealthIndicator and
    // real Postgres/Redis/MinIO containers. Only MEILI_URL points nowhere, so the probe
    // fails for a genuine network reason — proving the full unreachable -> down -> 200 chain,
    // not just that the controller tolerates a down status handed to it.
    const savedMeiliUrl = process.env.MEILI_URL;
    process.env.MEILI_URL = 'http://127.0.0.1:1';

    try {
      const { AppModule } = await import('../app.module');
      const unreachableModuleRef = await Test.createTestingModule({
        imports: [AppModule],
      })
        .overrideModule(AppConfigModule)
        .useModule(IntegrationConfigModule.register())
        .compile();

      const unreachableApp = unreachableModuleRef.createNestApplication();
      unreachableApp.setGlobalPrefix('v1', { exclude: [...routesOutsideV1Prefix] });
      await unreachableApp.init();

      try {
        const response = await request(unreachableApp.getHttpServer()).get('/v1/health/ready');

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
        await unreachableApp.close();
      }
    } finally {
      if (savedMeiliUrl === undefined) {
        delete process.env.MEILI_URL;
      } else {
        process.env.MEILI_URL = savedMeiliUrl;
      }
    }
  });

  it('returns 200 with Meilisearch reported down (ADR-002 degraded mode) — controller merge logic', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    // Controller-level check only: proves `ready()` merges a down indicator result into
    // `details` without failing, independent of what makes the indicator report down.
    // See the previous test for the real unreachable-network chain.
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
