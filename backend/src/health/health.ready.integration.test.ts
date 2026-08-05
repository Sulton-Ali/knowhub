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
  });
});
