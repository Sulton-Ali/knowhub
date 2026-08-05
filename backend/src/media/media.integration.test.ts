import path from 'node:path';

import { getQueueToken } from '@nestjs/bullmq';
import { type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Client } from 'minio';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import {
  ErrorCode,
  apiErrorEnvelopeSchema,
  mediaAssetResponseSchema,
  uploadIntentResponseSchema,
} from '@knowhub/contracts';

import { AppModule } from '../app.module';
import { BETTER_AUTH } from '../auth/auth.constants';
import type { KnowHubAuth } from '../auth/create-better-auth';
import { AppConfigModule } from '../config/app-config.module';
import { validEnvFixture } from '../config/env.schema';
import { closeDbClient, createDbClient } from '../db/client';
import { media_assets } from '../db/schema/media.schema';
import { routesOutsideV1Prefix } from '../http-routes-outside-v1';
import { ApiExceptionFilter } from '../http/api-exception.filter';
import { MEDIA_PROCESS_JOB_NAME, MEDIA_PROCESS_QUEUE } from './media-process.constants';
import type { MediaProcessJobPayload } from './media-process.job';
import { parseS3Endpoint } from '../health/s3-endpoint';
import {
  isContainerRuntimeAvailable,
  startInfraTestContainers,
  type StartedInfraTestContainers,
} from '../testing/infra-containers';
import { IntegrationConfigModule } from '../testing/integration-config.module';

describe('Media upload HTTP (Testcontainers)', () => {
  let infra: StartedInfraTestContainers | undefined;
  let dockerAvailable = false;
  let app: INestApplication;
  let auth: KnowHubAuth;
  let ownerToken: string;
  let otherToken: string;
  const enqueued: MediaProcessJobPayload[] = [];

  beforeAll(async () => {
    dockerAvailable = await isContainerRuntimeAvailable();
    if (!dockerAvailable) {
      return;
    }

    infra = await startInfraTestContainers();
    Object.assign(process.env, validEnvFixture, infra.env);

    const client = createDbClient(process.env['DATABASE_URL']!);
    await migrate(client.db, { migrationsFolder: path.join(__dirname, '../../drizzle') });
    await closeDbClient(client);

    const s3Endpoint = process.env['S3_ENDPOINT']!;
    const { endPoint, port, useSSL } = parseS3Endpoint(s3Endpoint);
    const minio = new Client({
      endPoint,
      port,
      useSSL,
      accessKey: process.env['S3_ACCESS_KEY']!,
      secretKey: process.env['S3_SECRET_KEY']!,
    });
    const bucket = process.env['S3_BUCKET_ORIGINALS']!;
    const bucketExists = await minio.bucketExists(bucket);
    if (!bucketExists) {
      await minio.makeBucket(bucket, process.env['S3_REGION'] ?? 'us-east-1');
    }

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideModule(AppConfigModule)
      .useModule(IntegrationConfigModule.register())
      .overrideProvider(getQueueToken(MEDIA_PROCESS_QUEUE))
      .useValue({
        add: vi.fn(async (name: string, data: MediaProcessJobPayload) => {
          if (name === MEDIA_PROCESS_JOB_NAME) {
            enqueued.push(data);
          }
          return { id: data.mediaId };
        }),
        getJob: vi.fn(async () => undefined),
      })
      .compile();

    app = moduleRef.createNestApplication();
    app.useGlobalFilters(new ApiExceptionFilter());
    app.setGlobalPrefix('v1', { exclude: [...routesOutsideV1Prefix] });
    await app.init();

    auth = moduleRef.get(BETTER_AUTH);

    const ownerSignUp = await auth.api.signUpEmail({
      body: {
        name: 'Media Owner',
        email: 'media-owner@example.com',
        password: 'ValidPass123!',
      } as never,
      headers: new Headers(),
    });
    const ownerSignIn = await auth.api.signInEmail({
      body: { email: 'media-owner@example.com', password: 'ValidPass123!' },
      headers: new Headers(),
    });
    ownerToken = ownerSignIn.token;

    const otherSignUp = await auth.api.signUpEmail({
      body: {
        name: 'Media Other',
        email: 'media-other@example.com',
        password: 'ValidPass123!',
      } as never,
      headers: new Headers(),
    });
    expect(otherSignUp.user.id).not.toBe(ownerSignUp.user.id);
    const otherSignIn = await auth.api.signInEmail({
      body: { email: 'media-other@example.com', password: 'ValidPass123!' },
      headers: new Headers(),
    });
    otherToken = otherSignIn.token;
  }, 180_000);

  afterAll(async () => {
    await app?.close();
    await infra?.stop();
  });

  it('upload-intent creates pending row and returns presigned uploadUrl', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    enqueued.length = 0;
    const idempotencyKey = '11111111-1111-4111-8111-111111111111';

    const response = await request(app.getHttpServer())
      .post('/v1/media/upload-intent')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('Idempotency-Key', idempotencyKey)
      .send({ mimeType: 'image/png', byteSize: 512 });

    expect(response.status).toBe(201);
    const body = uploadIntentResponseSchema.parse(response.body);
    expect(body.uploadUrl).toMatch(/^https?:\/\//);
    expect(body.expiresIn).toBe(900);

    const db = createDbClient(process.env['DATABASE_URL']!);
    const rows = await db.db.select().from(media_assets).where(eq(media_assets.id, body.mediaId));
    await closeDbClient(db);

    expect(rows).toHaveLength(1);
    expect(rows[0]?.status).toBe('pending');
    expect(rows[0]?.objectKey).toBe(`objects/original/${body.mediaId}`);
  });

  it('Idempotency-Key replay returns identical body without second row', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    const idempotencyKey = '22222222-2222-4222-8222-222222222222';

    const first = await request(app.getHttpServer())
      .post('/v1/media/upload-intent')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('Idempotency-Key', idempotencyKey)
      .send({ mimeType: 'image/jpeg', byteSize: 1024 });

    const second = await request(app.getHttpServer())
      .post('/v1/media/upload-intent')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('Idempotency-Key', idempotencyKey)
      .send({ mimeType: 'image/jpeg', byteSize: 1024 });

    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect(second.body).toEqual(first.body);

    const db = createDbClient(process.env['DATABASE_URL']!);
    const rows = await db.db.select().from(media_assets);
    await closeDbClient(db);

    const matching = rows.filter((row) => row.id === first.body.mediaId);
    expect(matching).toHaveLength(1);
  });

  it('complete enqueues media.process and GET returns pending shape', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    enqueued.length = 0;
    const idempotencyKey = '33333333-3333-4333-8333-333333333333';

    const intent = await request(app.getHttpServer())
      .post('/v1/media/upload-intent')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('Idempotency-Key', idempotencyKey)
      .send({ mimeType: 'image/webp', byteSize: 256 });

    const intentBody = uploadIntentResponseSchema.parse(intent.body);

    const complete = await request(app.getHttpServer())
      .post(`/v1/media/${intentBody.mediaId}/complete`)
      .set('Authorization', `Bearer ${ownerToken}`);

    expect(complete.status).toBe(204);
    expect(enqueued).toEqual([{ mediaId: intentBody.mediaId }]);

    const getRes = await request(app.getHttpServer())
      .get(`/v1/media/${intentBody.mediaId}`)
      .set('Authorization', `Bearer ${ownerToken}`);

    expect(getRes.status).toBe(200);
    const asset = mediaAssetResponseSchema.parse(getRes.body);
    expect(asset.status).toBe('pending');
    expect(asset.width).toBeNull();
    expect(asset.variants).toEqual([]);
  });

  it('returns NOT_OWNER for non-owner complete and GET', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    const idempotencyKey = '44444444-4444-4444-8444-444444444444';

    const intent = await request(app.getHttpServer())
      .post('/v1/media/upload-intent')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('Idempotency-Key', idempotencyKey)
      .send({ mimeType: 'image/png', byteSize: 128 });

    const mediaId = uploadIntentResponseSchema.parse(intent.body).mediaId;

    const complete = await request(app.getHttpServer())
      .post(`/v1/media/${mediaId}/complete`)
      .set('Authorization', `Bearer ${otherToken}`);

    expect(complete.status).toBe(403);
    expect(apiErrorEnvelopeSchema.parse(complete.body).error.code).toBe(ErrorCode.NOT_OWNER);

    const getRes = await request(app.getHttpServer())
      .get(`/v1/media/${mediaId}`)
      .set('Authorization', `Bearer ${otherToken}`);

    expect(getRes.status).toBe(403);
    expect(apiErrorEnvelopeSchema.parse(getRes.body).error.code).toBe(ErrorCode.NOT_OWNER);
  });
});
