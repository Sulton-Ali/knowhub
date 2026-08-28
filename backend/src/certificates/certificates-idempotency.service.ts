import { Inject, Injectable } from '@nestjs/common';
import type Redis from 'ioredis';

import { certificateSchema, ErrorCode, type Certificate } from '@knowhub/contracts';

import { RATE_LIMIT_REDIS } from '../rate-limit/rate-limit.module';
import { throwCertificatesDomainError } from './certificates-domain.error';
import {
  CERTIFICATE_ISSUE_IDEMPOTENCY_PENDING_MARKER,
  CERTIFICATE_ISSUE_IDEMPOTENCY_POLL_INTERVAL_MS,
  CERTIFICATE_ISSUE_IDEMPOTENCY_REDIS_PREFIX,
  CERTIFICATE_ISSUE_IDEMPOTENCY_TTL_SECONDS,
  CERTIFICATE_ISSUE_IDEMPOTENCY_WAIT_TIMEOUT_MS,
} from './certificates.constants';

/**
 * `POST /certificates` (manual issue) idempotency — the exact pattern
 * `media/media-idempotency.service.ts` implements for `POST /media/upload-intent`
 * (mirrored per this task's design note), specialised to `Certificate` instead of
 * `UploadIntentResponse`. A Redis key keyed by `userId` + `Idempotency-Key` is claimed
 * atomically (`SET … NX`); the winner runs `create` once and stores the final JSON;
 * losers poll until it appears or they time out. Replaying a key returns the ORIGINAL
 * certificate — this is the ONLY replay protection manual issue has, since the
 * `(user_id, test_id, attempt_id)` DB unique that protects the auto-issue path does not
 * cover this one (manual issue leaves both `NULL`).
 */
@Injectable()
export class CertificatesIdempotencyService {
  constructor(@Inject(RATE_LIMIT_REDIS) private readonly redis: Redis) {}

  private redisKey(userId: string, idempotencyKey: string): string {
    return `${CERTIFICATE_ISSUE_IDEMPOTENCY_REDIS_PREFIX}${userId}:${idempotencyKey}`;
  }

  async executeIssueIdempotent(
    userId: string,
    idempotencyKey: string,
    create: () => Promise<Certificate>,
  ): Promise<Certificate> {
    const key = this.redisKey(userId, idempotencyKey);

    const initial = await this.readFinalResponse(key);
    if (initial !== undefined) {
      return initial;
    }

    const rawBeforeClaim = await this.redis.get(key);
    if (rawBeforeClaim === CERTIFICATE_ISSUE_IDEMPOTENCY_PENDING_MARKER) {
      return this.waitForFinalResponse(key);
    }

    const claimed = await this.redis.set(
      key,
      CERTIFICATE_ISSUE_IDEMPOTENCY_PENDING_MARKER,
      'EX',
      CERTIFICATE_ISSUE_IDEMPOTENCY_TTL_SECONDS,
      'NX',
    );

    if (claimed !== 'OK') {
      return this.waitForFinalResponse(key);
    }

    try {
      const response = certificateSchema.parse(await create());
      await this.redis.set(
        key,
        JSON.stringify(response),
        'EX',
        CERTIFICATE_ISSUE_IDEMPOTENCY_TTL_SECONDS,
      );
      return response;
    } catch (err) {
      await this.redis.del(key);
      throw err;
    }
  }

  private async readFinalResponse(key: string): Promise<Certificate | undefined> {
    const raw = await this.redis.get(key);
    if (raw === null || raw === CERTIFICATE_ISSUE_IDEMPOTENCY_PENDING_MARKER) {
      return undefined;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return undefined;
    }
    const result = certificateSchema.safeParse(parsed);
    return result.success ? result.data : undefined;
  }

  private async waitForFinalResponse(key: string): Promise<Certificate> {
    const deadline = Date.now() + CERTIFICATE_ISSUE_IDEMPOTENCY_WAIT_TIMEOUT_MS;
    while (Date.now() < deadline) {
      const body = await this.readFinalResponse(key);
      if (body !== undefined) {
        return body;
      }
      await sleep(CERTIFICATE_ISSUE_IDEMPOTENCY_POLL_INTERVAL_MS);
    }
    throwCertificatesDomainError(ErrorCode.VALIDATION_FAILED, {
      fields: [{ path: 'Idempotency-Key', code: 'IDEMPOTENCY_IN_PROGRESS' }],
    });
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}
