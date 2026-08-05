import { Inject, Injectable } from '@nestjs/common';
import type Redis from 'ioredis';

import { uploadIntentResponseSchema, type UploadIntentResponse } from '@knowhub/contracts';

import { RATE_LIMIT_REDIS } from '../rate-limit/rate-limit.module';
import {
  MEDIA_UPLOAD_IDEMPOTENCY_REDIS_PREFIX,
  MEDIA_UPLOAD_PRESIGN_EXPIRY_SECONDS,
} from './media.constants';

@Injectable()
export class MediaIdempotencyService {
  constructor(@Inject(RATE_LIMIT_REDIS) private readonly redis: Redis) {}

  private redisKey(userId: string, idempotencyKey: string): string {
    return `${MEDIA_UPLOAD_IDEMPOTENCY_REDIS_PREFIX}${userId}:${idempotencyKey}`;
  }

  async getUploadIntentResponse(
    userId: string,
    idempotencyKey: string,
  ): Promise<UploadIntentResponse | undefined> {
    const raw = await this.redis.get(this.redisKey(userId, idempotencyKey));
    if (raw === null) {
      return undefined;
    }
    const parsed: unknown = JSON.parse(raw);
    return uploadIntentResponseSchema.parse(parsed);
  }

  async storeUploadIntentResponse(
    userId: string,
    idempotencyKey: string,
    response: UploadIntentResponse,
  ): Promise<void> {
    const body = uploadIntentResponseSchema.parse(response);
    await this.redis.set(
      this.redisKey(userId, idempotencyKey),
      JSON.stringify(body),
      'EX',
      MEDIA_UPLOAD_PRESIGN_EXPIRY_SECONDS,
    );
  }
}
