import path from 'node:path';
import { randomUUID } from 'node:crypto';

import { Test, type TestingModule } from '@nestjs/testing';
import { eq } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Client } from 'minio';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { MEDIA_VARIANT_FORMATS, MEDIA_VARIANT_LABELS } from '@knowhub/contracts';

import { validEnvFixture } from '../config/env.schema';
import { closeDbClient, createDbClient } from '../db/client';
import { auth_user } from '../db/schema/auth.schema';
import { media_assets, media_variants } from '../db/schema/media.schema';
import { parseS3Endpoint } from '../health/s3-endpoint';
import { AppConfigModule } from '../config/app-config.module';
import { DbModule } from '../db/db.module';
import { IntegrationConfigModule } from '../testing/integration-config.module';
import {
  isContainerRuntimeAvailable,
  startInfraTestContainers,
  type StartedInfraTestContainers,
} from '../testing/infra-containers';
import { MEDIA_VARIANT_MAX_EDGE_PX, STORAGE_PORT, mediaVariantObjectKey } from './media.constants';
import { MinioStorageAdapter } from './minio-storage.adapter';
import { MediaProcessService } from './media-process.service';
import { MediaRepository } from './media.repository';

describe('MediaProcessService (Testcontainers)', () => {
  let infra: StartedInfraTestContainers | undefined;
  let dockerAvailable = false;
  let service: MediaProcessService;
  let repository: MediaRepository;
  let minio: Client;
  let originalsBucket: string;
  let mediaBucket: string;
  let moduleRef: TestingModule;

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

    originalsBucket = process.env['S3_BUCKET_ORIGINALS']!;
    mediaBucket = process.env['S3_BUCKET_MEDIA']!;
    const s3Endpoint = process.env['S3_ENDPOINT']!;
    const { endPoint, port, useSSL } = parseS3Endpoint(s3Endpoint);
    minio = new Client({
      endPoint,
      port,
      useSSL,
      accessKey: process.env['S3_ACCESS_KEY']!,
      secretKey: process.env['S3_SECRET_KEY']!,
    });
    for (const bucket of [originalsBucket, mediaBucket]) {
      if (!(await minio.bucketExists(bucket))) {
        await minio.makeBucket(bucket, process.env['S3_REGION'] ?? 'us-east-1');
      }
    }

    moduleRef = await Test.createTestingModule({
      imports: [AppConfigModule, DbModule],
      providers: [
        MediaRepository,
        MinioStorageAdapter,
        {
          provide: STORAGE_PORT,
          useExisting: MinioStorageAdapter,
        },
        MediaProcessService,
      ],
    })
      .overrideModule(AppConfigModule)
      .useModule(IntegrationConfigModule.register())
      .compile();

    service = moduleRef.get(MediaProcessService);
    repository = moduleRef.get(MediaRepository);
  });

  afterAll(async () => {
    await moduleRef?.close();
    if (infra !== undefined) {
      await infra.stop();
    }
  });

  async function createOwner(): Promise<string> {
    const ownerId = randomUUID();
    const db = createDbClient(process.env['DATABASE_URL']!);
    await db.db.insert(auth_user).values({
      id: ownerId,
      name: 'Media Process Owner',
      email: `media-process-${ownerId}@example.com`,
    });
    await closeDbClient(db);
    return ownerId;
  }

  it('processes a pending asset end-to-end', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    const mediaId = randomUUID();
    const ownerId = await createOwner();
    const objectKey = `objects/original/${mediaId}`;
    const jpeg = await sharp({
      create: { width: 320, height: 240, channels: 3, background: '#336699' },
    })
      .jpeg()
      .toBuffer();

    await minio.putObject(originalsBucket, objectKey, jpeg, jpeg.length, {
      'Content-Type': 'image/jpeg',
    });

    const db = createDbClient(process.env['DATABASE_URL']!);
    await db.db.insert(media_assets).values({
      id: mediaId,
      ownerId,
      objectKey,
      mimeType: 'image/jpeg',
      byteSize: jpeg.length,
      status: 'pending',
    });
    await closeDbClient(db);

    await service.process(mediaId);

    const asset = await repository.findAssetById(mediaId);
    expect(asset?.status).toBe('ready');
    expect(asset?.mimeType).toBe('image/jpeg');
    expect(asset?.width).toBe(320);
    expect(asset?.height).toBe(240);
    expect(asset?.blurhash).toBeTruthy();
    expect(asset?.checksum).toMatch(/^[a-f0-9]{64}$/);

    const variants = await repository.listVariantsByMediaId(mediaId);
    expect(variants).toHaveLength(MEDIA_VARIANT_LABELS.length * MEDIA_VARIANT_FORMATS.length);

    for (const label of MEDIA_VARIANT_LABELS) {
      const maxEdge = MEDIA_VARIANT_MAX_EDGE_PX[label];
      for (const format of MEDIA_VARIANT_FORMATS) {
        const variant = variants.find((v) => v.label === label && v.format === format);
        expect(variant).toBeDefined();
        expect(variant!.objectKey).toBe(mediaVariantObjectKey(mediaId, label, format));
        expect(Math.max(variant!.width, variant!.height)).toBeLessThanOrEqual(maxEdge);

        const stat = await minio.statObject(mediaBucket, variant!.objectKey);
        expect(stat.size).toBeGreaterThan(0);
      }
    }

    const cleanup = createDbClient(process.env['DATABASE_URL']!);
    await cleanup.db.delete(media_variants).where(eq(media_variants.mediaId, mediaId));
    await cleanup.db.delete(media_assets).where(eq(media_assets.id, mediaId));
    await cleanup.db.delete(auth_user).where(eq(auth_user.id, ownerId));
    await closeDbClient(cleanup);
  });

  it('marks failed for corrupt bytes in MinIO', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    const mediaId = randomUUID();
    const ownerId = await createOwner();
    const objectKey = `objects/original/${mediaId}`;
    const garbage = Buffer.from('not-an-image');

    await minio.putObject(originalsBucket, objectKey, garbage, garbage.length);

    const db = createDbClient(process.env['DATABASE_URL']!);
    await db.db.insert(media_assets).values({
      id: mediaId,
      ownerId,
      objectKey,
      mimeType: 'image/png',
      byteSize: garbage.length,
      status: 'pending',
    });
    await closeDbClient(db);

    await service.process(mediaId);

    const asset = await repository.findAssetById(mediaId);
    expect(asset?.status).toBe('failed');
    expect(asset?.failureReason).toBe('decode_failed');
    expect(await repository.listVariantsByMediaId(mediaId)).toHaveLength(0);

    const cleanup = createDbClient(process.env['DATABASE_URL']!);
    await cleanup.db.delete(media_assets).where(eq(media_assets.id, mediaId));
    await cleanup.db.delete(auth_user).where(eq(auth_user.id, ownerId));
    await closeDbClient(cleanup);
  });
});
