import { beforeEach, describe, expect, it, vi } from 'vitest';

import { uploadIntentResponseSchema } from '@knowhub/contracts';

import {
  MEDIA_UPLOAD_IDEMPOTENCY_PENDING_MARKER,
  MEDIA_UPLOAD_IDEMPOTENCY_POLL_INTERVAL_MS,
  MEDIA_UPLOAD_IDEMPOTENCY_WAIT_TIMEOUT_MS,
  MEDIA_UPLOAD_PRESIGN_EXPIRY_SECONDS,
} from './media.constants';
import { MediaIdempotencyService } from './media-idempotency.service';

type StoredEntry = { value: string; expiresAtMs: number | null };

/** Minimal Redis subset for idempotency claim / poll tests. */
class MemoryRedis {
  private readonly store = new Map<string, StoredEntry>();

  async get(key: string): Promise<string | null> {
    const entry = this.store.get(key);
    if (!entry) {
      return null;
    }
    if (entry.expiresAtMs !== null && Date.now() > entry.expiresAtMs) {
      this.store.delete(key);
      return null;
    }
    return entry.value;
  }

  async set(key: string, value: string, ...args: Array<string | number>): Promise<'OK' | null> {
    let ttlSeconds: number | null = null;
    let nx = false;
    for (let i = 0; i < args.length; i += 1) {
      const arg = args[i];
      if (arg === 'EX') {
        ttlSeconds = Number(args[i + 1]);
        i += 1;
      } else if (arg === 'NX') {
        nx = true;
      }
    }
    if (nx) {
      const existing = await this.get(key);
      if (existing !== null) {
        return null;
      }
    }
    const expiresAtMs = ttlSeconds !== null ? Date.now() + ttlSeconds * 1000 : null;
    this.store.set(key, { value, expiresAtMs });
    return 'OK';
  }

  async del(key: string): Promise<number> {
    return this.store.delete(key) ? 1 : 0;
  }
}

describe('MediaIdempotencyService', () => {
  let redis: MemoryRedis;
  let service: MediaIdempotencyService;

  const userId = 'user-1';
  const idempotencyKey = '550e8400-e29b-41d4-a716-446655440000';

  beforeEach(() => {
    redis = new MemoryRedis();
    service = new MediaIdempotencyService(redis as never);
  });

  it('runs create once and stores final JSON', async () => {
    const create = vi.fn(async () => ({
      mediaId: '660e8400-e29b-41d4-a716-446655440001',
      uploadUrl: 'https://example/upload',
      expiresIn: MEDIA_UPLOAD_PRESIGN_EXPIRY_SECONDS,
    }));

    const result = await service.executeUploadIntentIdempotent(userId, idempotencyKey, create);
    expect(create).toHaveBeenCalledOnce();
    expect(uploadIntentResponseSchema.parse(result)).toEqual(result);

    const replay = await service.executeUploadIntentIdempotent(userId, idempotencyKey, create);
    expect(create).toHaveBeenCalledOnce();
    expect(replay).toEqual(result);
  });

  it('returns the same body when two calls overlap on the same key', async () => {
    let releaseCreate: (() => void) | undefined;
    const createGate = new Promise<void>((resolve) => {
      releaseCreate = resolve;
    });

    const create = vi.fn(async () => {
      await createGate;
      return {
        mediaId: '770e8400-e29b-41d4-a716-446655440002',
        uploadUrl: 'https://example/concurrent',
        expiresIn: MEDIA_UPLOAD_PRESIGN_EXPIRY_SECONDS,
      };
    });

    const first = service.executeUploadIntentIdempotent(userId, idempotencyKey, create);
    await vi.waitFor(() => {
      expect(create).toHaveBeenCalledOnce();
    });

    const second = service.executeUploadIntentIdempotent(userId, idempotencyKey, create);
    releaseCreate!();

    const [a, b] = await Promise.all([first, second]);
    expect(a).toEqual(b);
    expect(create).toHaveBeenCalledOnce();
  });

  it('deletes the Redis key when create fails so a retry can claim again', async () => {
    const failing = vi.fn(async () => {
      throw new Error('insert failed');
    });

    await expect(
      service.executeUploadIntentIdempotent(userId, idempotencyKey, failing),
    ).rejects.toThrow('insert failed');

    const success = vi.fn(async () => ({
      mediaId: '880e8400-e29b-41d4-a716-446655440003',
      uploadUrl: 'https://example/retry',
      expiresIn: MEDIA_UPLOAD_PRESIGN_EXPIRY_SECONDS,
    }));

    const result = await service.executeUploadIntentIdempotent(userId, idempotencyKey, success);
    expect(success).toHaveBeenCalledOnce();
    expect(result.mediaId).toBe('880e8400-e29b-41d4-a716-446655440003');
  });

  it('sets NX placeholder before create completes', async () => {
    const key = `kh:idempotency:media:${userId}:${idempotencyKey}`;
    let sawPending = false;

    const create = vi.fn(async () => {
      const raw = await redis.get(key);
      if (raw === MEDIA_UPLOAD_IDEMPOTENCY_PENDING_MARKER) {
        sawPending = true;
      }
      return {
        mediaId: '990e8400-e29b-41d4-a716-446655440004',
        uploadUrl: 'https://example/pending',
        expiresIn: MEDIA_UPLOAD_PRESIGN_EXPIRY_SECONDS,
      };
    });

    await service.executeUploadIntentIdempotent(userId, idempotencyKey, create);
    expect(sawPending).toBe(true);
  });
});

describe('MediaIdempotencyService wait timeout', () => {
  it('throws when final body never arrives', async () => {
    vi.useFakeTimers();
    const redis = new MemoryRedis();
    const service = new MediaIdempotencyService(redis as never);
    const userId = 'user-timeout';
    const idempotencyKey = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const key = `kh:idempotency:media:${userId}:${idempotencyKey}`;

    await redis.set(
      key,
      MEDIA_UPLOAD_IDEMPOTENCY_PENDING_MARKER,
      'EX',
      MEDIA_UPLOAD_PRESIGN_EXPIRY_SECONDS,
    );

    const assertion = expect(
      service.executeUploadIntentIdempotent(userId, idempotencyKey, async () => ({
        mediaId: '00000000-0000-4000-8000-000000000001',
        uploadUrl: 'https://example/nope',
        expiresIn: MEDIA_UPLOAD_PRESIGN_EXPIRY_SECONDS,
      })),
    ).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
      details: { fields: [{ path: 'Idempotency-Key', code: 'IDEMPOTENCY_IN_PROGRESS' }] },
    });

    await vi.advanceTimersByTimeAsync(
      MEDIA_UPLOAD_IDEMPOTENCY_WAIT_TIMEOUT_MS + MEDIA_UPLOAD_IDEMPOTENCY_POLL_INTERVAL_MS,
    );

    await assertion;

    vi.useRealTimers();
  });
});
