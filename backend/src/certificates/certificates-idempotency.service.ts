import { Inject, Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import type Redis from 'ioredis';

import { certificateSchema, ErrorCode, type Certificate } from '@knowhub/contracts';

import { RATE_LIMIT_REDIS } from '../rate-limit/rate-limit.module';
import { throwCertificatesDomainError } from './certificates-domain.error';
import {
  CERTIFICATE_ISSUE_IDEMPOTENCY_POLL_INTERVAL_MS,
  CERTIFICATE_ISSUE_IDEMPOTENCY_REDIS_PREFIX,
  CERTIFICATE_ISSUE_IDEMPOTENCY_TTL_SECONDS,
  CERTIFICATE_ISSUE_IDEMPOTENCY_WAIT_TIMEOUT_MS,
} from './certificates.constants';

/** A stored idempotency record — always carries the hash of the request body that
 * claimed the key; `response` only once the winner has finished `create()`. */
type IdempotencyRecord = { bodyHash: string; response?: Certificate };

/** Deep, key-sorted `JSON.stringify` so two structurally-equal bodies always hash the
 * same, regardless of property insertion order. */
function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalize);
  }
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return Object.fromEntries(
      Object.keys(record)
        .sort()
        .map((key) => [key, canonicalize(record[key])]),
    );
  }
  return value;
}

/** Hash of the request body a caller claims an `Idempotency-Key` with — a replay of the
 * same key with a DIFFERENT body is a caller error, not a safe replay (owner ruling,
 * 2026-08-29; `docs/05-API.md` § Certificates). `undefined`-valued keys (an omitted
 * optional field) drop out of `JSON.stringify` the same way whether the caller wrote the
 * key with an `undefined` value or left it out entirely, so both hash identically. */
export function hashIdempotencyBody(body: unknown): string {
  return createHash('sha256')
    .update(JSON.stringify(canonicalize(body)))
    .digest('hex');
}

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
 *
 * DELIBERATE DIVERGENCE from `media-idempotency.service.ts` (owner ruling, 2026-08-29):
 * this store also carries a hash of the request body. `POST /media/upload-intent` keys
 * on `Idempotency-Key` alone — replaying it with a different body still returns the
 * first response, which is harmless there (the response is just a presigned upload
 * slot). Manual issue names a specific student by id; silently returning the first
 * call's certificate for a differently-bodied replay would hand out someone else's
 * certificate (or the wrong title/expiry) instead of erroring. A body-hash mismatch is
 * `409 IDEMPOTENCY_KEY_REUSED` and `create` is never called for the mismatched request.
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
    bodyHash: string,
    create: () => Promise<Certificate>,
  ): Promise<Certificate> {
    const key = this.redisKey(userId, idempotencyKey);

    const existing = await this.readRecord(key);
    if (existing !== undefined) {
      this.assertBodyHashMatches(existing.bodyHash, bodyHash);
      if (existing.response !== undefined) {
        return existing.response;
      }
      return this.waitForFinalResponse(key, bodyHash);
    }

    const claimed = await this.redis.set(
      key,
      JSON.stringify({ bodyHash } satisfies IdempotencyRecord),
      'EX',
      CERTIFICATE_ISSUE_IDEMPOTENCY_TTL_SECONDS,
      'NX',
    );

    if (claimed !== 'OK') {
      // Lost the claim race — someone else's request (same body, or a rejected mismatch)
      // got there first between our `readRecord` above and this `SET NX`.
      const raced = await this.readRecord(key);
      if (raced === undefined) {
        // The key is gone again: the racing winner's `create()` already failed and
        // deleted it (between our failed `SET NX` above and this `readRecord`). Nothing
        // will ever fill in a `response` for a record that no longer exists, so waiting
        // on it would just burn the full timeout for nothing. The key is free — re-attempt
        // the claim instead of waiting on it.
        return this.executeIssueIdempotent(userId, idempotencyKey, bodyHash, create);
      }
      this.assertBodyHashMatches(raced.bodyHash, bodyHash);
      if (raced.response !== undefined) {
        return raced.response;
      }
      return this.waitForFinalResponse(key, bodyHash);
    }

    try {
      const response = certificateSchema.parse(await create());
      await this.redis.set(
        key,
        JSON.stringify({ bodyHash, response } satisfies IdempotencyRecord),
        'EX',
        CERTIFICATE_ISSUE_IDEMPOTENCY_TTL_SECONDS,
      );
      return response;
    } catch (err) {
      await this.redis.del(key);
      throw err;
    }
  }

  private assertBodyHashMatches(storedHash: string, bodyHash: string): void {
    if (storedHash !== bodyHash) {
      throwCertificatesDomainError(ErrorCode.IDEMPOTENCY_KEY_REUSED);
    }
  }

  private async readRecord(key: string): Promise<IdempotencyRecord | undefined> {
    const raw = await this.redis.get(key);
    if (raw === null) {
      return undefined;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return undefined;
    }
    if (
      typeof parsed !== 'object' ||
      parsed === null ||
      typeof (parsed as { bodyHash?: unknown }).bodyHash !== 'string'
    ) {
      return undefined;
    }
    const record = parsed as { bodyHash: string; response?: unknown };
    if (record.response === undefined) {
      return { bodyHash: record.bodyHash };
    }
    const result = certificateSchema.safeParse(record.response);
    return result.success
      ? { bodyHash: record.bodyHash, response: result.data }
      : { bodyHash: record.bodyHash };
  }

  private async waitForFinalResponse(key: string, bodyHash: string): Promise<Certificate> {
    const deadline = Date.now() + CERTIFICATE_ISSUE_IDEMPOTENCY_WAIT_TIMEOUT_MS;
    while (Date.now() < deadline) {
      const record = await this.readRecord(key);
      if (record !== undefined) {
        this.assertBodyHashMatches(record.bodyHash, bodyHash);
        if (record.response !== undefined) {
          return record.response;
        }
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
