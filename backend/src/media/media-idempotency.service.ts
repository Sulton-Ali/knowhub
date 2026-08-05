import { Inject, Injectable } from '@nestjs/common';
import type Redis from 'ioredis';

import {
  ErrorCode,
  uploadIntentResponseSchema,
  type UploadIntentResponse,
} from '@knowhub/contracts';

import { RATE_LIMIT_REDIS } from '../rate-limit/rate-limit.module';
import { throwMediaDomainError } from './media-domain.error';
import {
  MEDIA_UPLOAD_IDEMPOTENCY_PENDING_MARKER,
  MEDIA_UPLOAD_IDEMPOTENCY_POLL_INTERVAL_MS,
  MEDIA_UPLOAD_IDEMPOTENCY_REDIS_PREFIX,
  MEDIA_UPLOAD_IDEMPOTENCY_WAIT_TIMEOUT_MS,
  MEDIA_UPLOAD_PRESIGN_EXPIRY_SECONDS,
} from './media.constants';

@Injectable()
export class MediaIdempotencyService {
  constructor(@Inject(RATE_LIMIT_REDIS) private readonly redis: Redis) {}

  private redisKey(userId: string, idempotencyKey: string): string {
    return `${MEDIA_UPLOAD_IDEMPOTENCY_REDIS_PREFIX}${userId}:${idempotencyKey}`;
  }

  /**
   * Atomically claims the idempotency key, runs `create` once, stores the final response.
   * Losers poll until the winner stores JSON or timeout.
   */
  async executeUploadIntentIdempotent(
    userId: string,
    idempotencyKey: string,
    create: () => Promise<UploadIntentResponse>,
  ): Promise<UploadIntentResponse> {
    const key = this.redisKey(userId, idempotencyKey);

    const initial = await this.readFinalResponse(key);
    if (initial !== undefined) {
      return initial;
    }

    const rawBeforeClaim = await this.redis.get(key);
    if (rawBeforeClaim === MEDIA_UPLOAD_IDEMPOTENCY_PENDING_MARKER) {
      return this.waitForFinalResponse(key);
    }

    const claimed = await this.redis.set(
      key,
      MEDIA_UPLOAD_IDEMPOTENCY_PENDING_MARKER,
      'EX',
      MEDIA_UPLOAD_PRESIGN_EXPIRY_SECONDS,
      'NX',
    );

    if (claimed !== 'OK') {
      return this.waitForFinalResponse(key);
    }

    try {
      const response = uploadIntentResponseSchema.parse(await create());
      await this.redis.set(
        key,
        JSON.stringify(response),
        'EX',
        MEDIA_UPLOAD_PRESIGN_EXPIRY_SECONDS,
      );
      return response;
    } catch (err) {
      await this.redis.del(key);
      throw err;
    }
  }

  private async readFinalResponse(key: string): Promise<UploadIntentResponse | undefined> {
    const raw = await this.redis.get(key);
    if (raw === null || raw === MEDIA_UPLOAD_IDEMPOTENCY_PENDING_MARKER) {
      return undefined;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return undefined;
    }
    const result = uploadIntentResponseSchema.safeParse(parsed);
    return result.success ? result.data : undefined;
  }

  private async waitForFinalResponse(key: string): Promise<UploadIntentResponse> {
    const deadline = Date.now() + MEDIA_UPLOAD_IDEMPOTENCY_WAIT_TIMEOUT_MS;
    while (Date.now() < deadline) {
      const body = await this.readFinalResponse(key);
      if (body !== undefined) {
        return body;
      }
      await sleep(MEDIA_UPLOAD_IDEMPOTENCY_POLL_INTERVAL_MS);
    }
    throwMediaDomainError(ErrorCode.VALIDATION_FAILED, {
      fields: [{ path: 'Idempotency-Key', code: 'IDEMPOTENCY_IN_PROGRESS' }],
    });
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}
