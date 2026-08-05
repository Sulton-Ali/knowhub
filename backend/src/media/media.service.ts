import { randomUUID } from 'node:crypto';

import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { z } from 'zod';

import { ErrorCode, type MediaAssetResponse, type UploadIntentResponse } from '@knowhub/contracts';

import type { Env } from '../config/env.schema';
import { assertMediaOwner, throwMediaDomainError } from './media-domain.error';
import { MediaIdempotencyService } from './media-idempotency.service';
import { MediaQueueService } from './media-queue.service';
import { mapAssetStatus, MediaRepository } from './media.repository';
import { MEDIA_UPLOAD_PRESIGN_EXPIRY_SECONDS, STORAGE_PORT } from './media.constants';
import type { StoragePort } from './storage.port';
import type { UploadIntentRequest } from './media.dto';

const idempotencyKeySchema = z.uuid();

@Injectable()
export class MediaService {
  constructor(
    private readonly repository: MediaRepository,
    private readonly idempotency: MediaIdempotencyService,
    private readonly mediaQueue: MediaQueueService,
    @Inject(STORAGE_PORT) private readonly storage: StoragePort,
    private readonly config: ConfigService<Env, true>,
  ) {}

  private validateIdempotencyKey(raw: string | undefined): string {
    const parsed = idempotencyKeySchema.safeParse(raw);
    if (!parsed.success) {
      throwMediaDomainError(ErrorCode.VALIDATION_FAILED, { field: 'Idempotency-Key' });
    }
    return parsed.data;
  }

  private originalObjectKey(mediaId: string): string {
    return `objects/original/${mediaId}`;
  }

  async createUploadIntent(
    userId: string,
    idempotencyKeyRaw: string | undefined,
    body: UploadIntentRequest,
  ): Promise<UploadIntentResponse> {
    const idempotencyKey = this.validateIdempotencyKey(idempotencyKeyRaw);

    const cached = await this.idempotency.getUploadIntentResponse(userId, idempotencyKey);
    if (cached !== undefined) {
      return cached;
    }

    const mediaId = randomUUID();
    const objectKey = this.originalObjectKey(mediaId);
    const bucket = this.config.get('S3_BUCKET_ORIGINALS', { infer: true });

    await this.repository.insertPendingAsset({
      ...body,
      ownerId: userId,
      objectKey,
      id: mediaId,
    });

    const uploadUrl = await this.storage.presignedPutUrl({
      bucket,
      objectKey,
      expirySeconds: MEDIA_UPLOAD_PRESIGN_EXPIRY_SECONDS,
    });

    const response: UploadIntentResponse = {
      mediaId,
      uploadUrl,
      expiresIn: MEDIA_UPLOAD_PRESIGN_EXPIRY_SECONDS,
    };

    await this.idempotency.storeUploadIntentResponse(userId, idempotencyKey, response);
    return response;
  }

  async completeUpload(userId: string, mediaId: string): Promise<void> {
    const asset = await this.repository.findAssetById(mediaId);
    if (asset === undefined) {
      throwMediaDomainError(ErrorCode.NOT_FOUND);
    }
    assertMediaOwner(asset.ownerId, userId);
    await this.mediaQueue.enqueueProcess(mediaId);
  }

  async getAsset(userId: string, mediaId: string): Promise<MediaAssetResponse> {
    const asset = await this.repository.findAssetById(mediaId);
    if (asset === undefined) {
      throwMediaDomainError(ErrorCode.NOT_FOUND);
    }
    assertMediaOwner(asset.ownerId, userId);

    const variantRows = await this.repository.listVariantsByMediaId(mediaId);

    return {
      mediaId: asset.id,
      status: mapAssetStatus(asset.status),
      width: asset.width,
      height: asset.height,
      blurhash: asset.blurhash,
      variants: variantRows.map((row) => ({
        label: row.label as MediaAssetResponse['variants'][number]['label'],
        format: row.format as MediaAssetResponse['variants'][number]['format'],
        objectKey: row.objectKey,
        width: row.width,
        height: row.height,
        byteSize: row.byteSize,
      })),
    };
  }
}
