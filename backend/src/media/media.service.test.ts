import type { Env } from '../config/env.schema';
import { ConfigService } from '@nestjs/config';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ErrorCode } from '@knowhub/contracts';

import { MEDIA_UPLOAD_PRESIGN_EXPIRY_SECONDS } from './media.constants';
import { MediaIdempotencyService } from './media-idempotency.service';
import { MediaQueueService } from './media-queue.service';
import { MediaRepository } from './media.repository';
import { MediaService } from './media.service';
import type { StoragePort } from './storage.port';

describe('MediaService', () => {
  const userId = 'user-owner-1';
  const idempotencyKey = '550e8400-e29b-41d4-a716-446655440000';

  let repository: {
    insertPendingAsset: ReturnType<typeof vi.fn>;
    findAssetById: ReturnType<typeof vi.fn>;
    listVariantsByMediaId: ReturnType<typeof vi.fn>;
  };
  let idempotency: {
    getUploadIntentResponse: ReturnType<typeof vi.fn>;
    storeUploadIntentResponse: ReturnType<typeof vi.fn>;
  };
  let mediaQueue: { enqueueProcess: ReturnType<typeof vi.fn> };
  let storage: StoragePort;
  let config: ConfigService<Env, true>;

  let service: MediaService;

  beforeEach(() => {
    repository = {
      insertPendingAsset: vi.fn(async (input) => ({
        id: input.id,
        ownerId: input.ownerId,
        objectKey: input.objectKey,
        mimeType: input.mimeType,
        byteSize: input.byteSize,
        status: 'pending' as const,
        width: null,
        height: null,
        blurhash: null,
        checksum: null,
        failureReason: null,
        createdAt: new Date(),
      })),
      findAssetById: vi.fn(),
      listVariantsByMediaId: vi.fn(async () => []),
    };
    idempotency = {
      getUploadIntentResponse: vi.fn(async () => undefined),
      storeUploadIntentResponse: vi.fn(async () => {}),
    };
    mediaQueue = { enqueueProcess: vi.fn(async () => {}) };
    storage = {
      presignedPutUrl: vi.fn(async () => 'https://minio.example/upload'),
      ensureBucket: vi.fn(async () => {}),
    };
    config = {
      get: vi.fn((key: keyof Env) => {
        if (key === 'S3_BUCKET_ORIGINALS') {
          return 'knowhub-originals';
        }
        throw new Error(`unexpected config key ${String(key)}`);
      }),
    } as unknown as ConfigService<Env, true>;

    service = new MediaService(
      repository as unknown as MediaRepository,
      idempotency as unknown as MediaIdempotencyService,
      mediaQueue as unknown as MediaQueueService,
      storage,
      config,
    );
  });

  it('rejects invalid Idempotency-Key', async () => {
    await expect(
      service.createUploadIntent(userId, 'not-a-uuid', {
        mimeType: 'image/png',
        byteSize: 1024,
      }),
    ).rejects.toMatchObject({ code: ErrorCode.VALIDATION_FAILED });
  });

  it('returns cached upload-intent response on replay', async () => {
    const cached = {
      mediaId: '660e8400-e29b-41d4-a716-446655440001',
      uploadUrl: 'https://minio.example/replay',
      expiresIn: MEDIA_UPLOAD_PRESIGN_EXPIRY_SECONDS,
    };
    idempotency.getUploadIntentResponse.mockResolvedValue(cached);

    const result = await service.createUploadIntent(userId, idempotencyKey, {
      mimeType: 'image/jpeg',
      byteSize: 2048,
    });

    expect(result).toEqual(cached);
    expect(repository.insertPendingAsset).not.toHaveBeenCalled();
    expect(storage.presignedPutUrl).not.toHaveBeenCalled();
  });

  it('creates pending asset and presigns on first upload-intent', async () => {
    const result = await service.createUploadIntent(userId, idempotencyKey, {
      mimeType: 'image/webp',
      byteSize: 4096,
    });

    expect(result.uploadUrl).toBe('https://minio.example/upload');
    expect(result.expiresIn).toBe(MEDIA_UPLOAD_PRESIGN_EXPIRY_SECONDS);
    expect(repository.insertPendingAsset).toHaveBeenCalledOnce();
    expect(idempotency.storeUploadIntentResponse).toHaveBeenCalledWith(
      userId,
      idempotencyKey,
      expect.objectContaining({ mediaId: result.mediaId }),
    );
    expect(storage.presignedPutUrl).toHaveBeenCalledWith(
      expect.objectContaining({
        bucket: 'knowhub-originals',
        objectKey: `objects/original/${result.mediaId}`,
        expirySeconds: MEDIA_UPLOAD_PRESIGN_EXPIRY_SECONDS,
      }),
    );
  });

  it('returns NOT_OWNER when completing another users asset', async () => {
    repository.findAssetById.mockResolvedValue({
      id: '660e8400-e29b-41d4-a716-446655440002',
      ownerId: 'other-user',
      status: 'pending',
    });

    await expect(
      service.completeUpload(userId, '660e8400-e29b-41d4-a716-446655440002'),
    ).rejects.toMatchObject({ code: ErrorCode.NOT_OWNER });
    expect(mediaQueue.enqueueProcess).not.toHaveBeenCalled();
  });

  it('enqueues media.process for owner on complete', async () => {
    const mediaId = '660e8400-e29b-41d4-a716-446655440003';
    repository.findAssetById.mockResolvedValue({
      id: mediaId,
      ownerId: userId,
      status: 'pending',
    });

    await service.completeUpload(userId, mediaId);
    expect(mediaQueue.enqueueProcess).toHaveBeenCalledWith(mediaId);
  });
});
