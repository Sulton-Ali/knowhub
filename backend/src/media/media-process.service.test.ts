import { ConfigService } from '@nestjs/config';
import { MEDIA_VARIANT_FORMATS, MEDIA_VARIANT_LABELS } from '@knowhub/contracts';
import sharp from 'sharp';
import { describe, expect, it, vi } from 'vitest';

import type { Env } from '../config/env.schema';
import { mediaVariantObjectKey } from './media.constants';
import type { MediaAssetRow, MediaRepository } from './media.repository';
import { MediaProcessService } from './media-process.service';
import type { StoragePort } from './storage.port';

const mediaId = '11111111-1111-4111-8111-111111111111';

function pendingAsset(overrides: Partial<MediaAssetRow> = {}): MediaAssetRow {
  return {
    id: mediaId,
    ownerId: 'owner-1',
    objectKey: 'objects/original/test.jpg',
    mimeType: 'image/jpeg',
    byteSize: 1024,
    width: null,
    height: null,
    blurhash: null,
    checksum: null,
    status: 'pending',
    failureReason: null,
    createdAt: new Date(),
    ...overrides,
  };
}

function configService(): ConfigService<Env, true> {
  return {
    get: vi.fn((key: keyof Env) => {
      if (key === 'S3_BUCKET_ORIGINALS') {
        return 'knowhub-originals';
      }
      if (key === 'S3_BUCKET_MEDIA') {
        return 'knowhub-media';
      }
      throw new Error(`unexpected config key ${String(key)}`);
    }),
  } as unknown as ConfigService<Env, true>;
}

async function tinyJpegBuffer(): Promise<Buffer> {
  return sharp({
    create: {
      width: 200,
      height: 100,
      channels: 3,
      background: { r: 10, g: 120, b: 200 },
    },
  })
    .jpeg()
    .toBuffer();
}

describe('MediaProcessService', () => {
  it('marks ready with 12 variants and blurhash for a valid JPEG', async () => {
    const jpeg = await tinyJpegBuffer();
    const putObject = vi.fn(async () => undefined);
    const storage: StoragePort = {
      presignedPutUrl: vi.fn(),
      ensureBucket: vi.fn(async () => undefined),
      getObject: vi.fn(async () => jpeg),
      putObject,
    };

    const findAssetById = vi.fn(async () => pendingAsset());
    const persistProcessedAsset = vi.fn<
      (input: Parameters<MediaRepository['persistProcessedAsset']>[0]) => Promise<void>
    >(async () => undefined);
    const markAssetFailed = vi.fn(async () => undefined);

    const service = new MediaProcessService(
      {
        findAssetById,
        persistProcessedAsset,
        markAssetFailed,
      } as never,
      storage,
      configService(),
    );

    await service.process(mediaId);

    expect(markAssetFailed).not.toHaveBeenCalled();
    expect(persistProcessedAsset).toHaveBeenCalledTimes(1);
    const persisted = persistProcessedAsset.mock.calls[0]?.[0];
    if (persisted === undefined) {
      throw new Error('expected persistProcessedAsset call');
    }

    expect(persisted.mediaId).toBe(mediaId);
    expect(persisted.mimeType).toBe('image/jpeg');
    expect(persisted.width).toBe(200);
    expect(persisted.height).toBe(100);
    expect(persisted.blurhash.length).toBeGreaterThan(6);
    expect(persisted.checksum).toMatch(/^[a-f0-9]{64}$/);
    expect(persisted.variants).toHaveLength(
      MEDIA_VARIANT_LABELS.length * MEDIA_VARIANT_FORMATS.length,
    );

    for (const label of MEDIA_VARIANT_LABELS) {
      for (const format of MEDIA_VARIANT_FORMATS) {
        expect(persisted.variants).toContainEqual(
          expect.objectContaining({
            label,
            format,
            objectKey: mediaVariantObjectKey(mediaId, label, format),
          }),
        );
      }
    }

    expect(putObject).toHaveBeenCalledTimes(12);
  });

  it('marks failed when original bytes are not an image', async () => {
    const storage: StoragePort = {
      presignedPutUrl: vi.fn(),
      ensureBucket: vi.fn(async () => undefined),
      getObject: vi.fn(async () => Buffer.from('definitely-not-an-image')),
      putObject: vi.fn(),
    };

    const markAssetFailed = vi.fn(async () => undefined);
    const persistProcessedAsset = vi.fn(async () => undefined);

    const service = new MediaProcessService(
      {
        findAssetById: vi.fn(async () => pendingAsset()),
        persistProcessedAsset,
        markAssetFailed,
      } as never,
      storage,
      configService(),
    );

    await service.process(mediaId);

    expect(persistProcessedAsset).not.toHaveBeenCalled();
    expect(markAssetFailed).toHaveBeenCalledWith(mediaId, 'decode_failed');
  });

  it('no-ops when asset is already ready', async () => {
    const storage: StoragePort = {
      presignedPutUrl: vi.fn(),
      ensureBucket: vi.fn(),
      getObject: vi.fn(),
      putObject: vi.fn(),
    };

    const getObject = storage.getObject as ReturnType<typeof vi.fn>;
    const service = new MediaProcessService(
      {
        findAssetById: vi.fn(async () => pendingAsset({ status: 'ready', width: 1, height: 1 })),
      } as never,
      storage,
      configService(),
    );

    await service.process(mediaId);

    expect(getObject).not.toHaveBeenCalled();
  });
});
