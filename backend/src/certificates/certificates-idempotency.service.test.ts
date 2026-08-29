import { beforeEach, describe, expect, it, vi } from 'vitest';

import { certificateSchema } from '@knowhub/contracts';

import {
  CERTIFICATE_ISSUE_IDEMPOTENCY_POLL_INTERVAL_MS,
  CERTIFICATE_ISSUE_IDEMPOTENCY_WAIT_TIMEOUT_MS,
} from './certificates.constants';
import {
  CertificatesIdempotencyService,
  hashIdempotencyBody,
} from './certificates-idempotency.service';

type StoredEntry = { value: string; expiresAtMs: number | null };

/** Minimal Redis subset for idempotency claim / poll tests — same shape as
 * `media/media-idempotency.service.test.ts`'s `MemoryRedis`. */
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

function certificate(overrides: Partial<ReturnType<typeof baseCertificate>> = {}) {
  return { ...baseCertificate(), ...overrides };
}

function baseCertificate() {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    code: 'K7H2M9QX4T3B',
    testId: null,
    attemptId: null,
    holderName: 'Aziza Karimova',
    title: 'Manual title',
    issuerName: 'Prof. B. Rakhimov',
    scorePercent: null,
    issuedAt: '2026-08-04T10:30:00.000Z',
    expiresAt: null,
    revokedAt: null,
    revocationReason: null,
    verificationCount: 0,
  };
}

describe('hashIdempotencyBody', () => {
  it('hashes structurally-equal bodies identically regardless of key order', () => {
    const a = { userId: 'u1', title: 'T', templateId: 't1' };
    const b = { templateId: 't1', userId: 'u1', title: 'T' };
    expect(hashIdempotencyBody(a)).toBe(hashIdempotencyBody(b));
  });

  it('hashes an omitted optional key the same as one explicitly set to undefined', () => {
    const a = { userId: 'u1', title: 'T' };
    const b = { userId: 'u1', title: 'T', templateId: undefined };
    expect(hashIdempotencyBody(a)).toBe(hashIdempotencyBody(b));
  });

  it('hashes a different body to a different value', () => {
    expect(hashIdempotencyBody({ userId: 'u1', title: 'T' })).not.toBe(
      hashIdempotencyBody({ userId: 'u2', title: 'T' }),
    );
  });
});

describe('CertificatesIdempotencyService', () => {
  let redis: MemoryRedis;
  let service: CertificatesIdempotencyService;

  const userId = 'teacher-1';
  const idempotencyKey = '550e8400-e29b-41d4-a716-446655440000';
  const bodyHash = hashIdempotencyBody({ userId: 'student-1', title: 'Title' });
  const otherBodyHash = hashIdempotencyBody({ userId: 'student-2', title: 'Other' });

  beforeEach(() => {
    redis = new MemoryRedis();
    service = new CertificatesIdempotencyService(redis as never);
  });

  it('runs create once and stores the final certificate', async () => {
    const create = vi.fn(async () => certificate());

    const result = await service.executeIssueIdempotent(userId, idempotencyKey, bodyHash, create);
    expect(create).toHaveBeenCalledOnce();
    expect(certificateSchema.parse(result)).toEqual(result);

    const replay = await service.executeIssueIdempotent(userId, idempotencyKey, bodyHash, create);
    expect(create).toHaveBeenCalledOnce();
    expect(replay).toEqual(result);
  });

  it('same key, DIFFERENT body: IDEMPOTENCY_KEY_REUSED, and create is never called for the mismatch', async () => {
    const create = vi.fn(async () => certificate());
    await service.executeIssueIdempotent(userId, idempotencyKey, bodyHash, create);
    expect(create).toHaveBeenCalledOnce();

    const secondCreate = vi.fn(async () =>
      certificate({ id: '22222222-2222-4222-8222-222222222222' }),
    );
    await expect(
      service.executeIssueIdempotent(userId, idempotencyKey, otherBodyHash, secondCreate),
    ).rejects.toMatchObject({ code: 'IDEMPOTENCY_KEY_REUSED' });
    expect(secondCreate).not.toHaveBeenCalled();
  });

  it('same key, DIFFERENT body while the first call is still pending: IDEMPOTENCY_KEY_REUSED without waiting', async () => {
    let releaseFirst: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const firstCreate = vi.fn(async () => {
      await gate;
      return certificate();
    });

    const first = service.executeIssueIdempotent(userId, idempotencyKey, bodyHash, firstCreate);
    await vi.waitFor(() => {
      expect(firstCreate).toHaveBeenCalledOnce();
    });

    const secondCreate = vi.fn(async () =>
      certificate({ id: '22222222-2222-4222-8222-222222222222' }),
    );
    await expect(
      service.executeIssueIdempotent(userId, idempotencyKey, otherBodyHash, secondCreate),
    ).rejects.toMatchObject({ code: 'IDEMPOTENCY_KEY_REUSED' });
    expect(secondCreate).not.toHaveBeenCalled();

    releaseFirst!();
    await first;
  });

  it('returns the same body when two SAME-body calls overlap on the same key', async () => {
    let releaseCreate: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      releaseCreate = resolve;
    });
    const create = vi.fn(async () => {
      await gate;
      return certificate();
    });

    const first = service.executeIssueIdempotent(userId, idempotencyKey, bodyHash, create);
    await vi.waitFor(() => {
      expect(create).toHaveBeenCalledOnce();
    });

    const second = service.executeIssueIdempotent(userId, idempotencyKey, bodyHash, create);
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
      service.executeIssueIdempotent(userId, idempotencyKey, bodyHash, failing),
    ).rejects.toThrow('insert failed');

    const retryId = '33333333-3333-4333-8333-333333333333';
    const success = vi.fn(async () => certificate({ id: retryId }));
    const result = await service.executeIssueIdempotent(userId, idempotencyKey, bodyHash, success);
    expect(success).toHaveBeenCalledOnce();
    expect(result.id).toBe(retryId);
  });

  it('lost the claim race with a mismatched body already stored: IDEMPOTENCY_KEY_REUSED, create never called', async () => {
    const key = `kh:idempotency:certificates:${userId}:${idempotencyKey}`;
    const originalSet = redis.set.bind(redis);
    // Simulate another request's `SET … NX` landing, with a DIFFERENT body, between our
    // own `readRecord` (saw nothing) and our own `SET … NX` call.
    vi.spyOn(redis, 'set').mockImplementationOnce(async () => {
      await originalSet(key, JSON.stringify({ bodyHash: otherBodyHash }), 'EX', 900);
      return null;
    });

    const create = vi.fn(async () => certificate());
    await expect(
      service.executeIssueIdempotent(userId, idempotencyKey, bodyHash, create),
    ).rejects.toMatchObject({ code: 'IDEMPOTENCY_KEY_REUSED' });
    expect(create).not.toHaveBeenCalled();
  });

  it("lost the claim race but the key is already gone (the winner's create failed): re-attempts the claim instead of waiting", async () => {
    let setCalls = 0;
    const originalSet = redis.set.bind(redis);
    vi.spyOn(redis, 'set').mockImplementation(async (...args) => {
      setCalls += 1;
      if (setCalls === 1) {
        // First `SET … NX`: lose the race, but leave nothing behind — the racing
        // winner's `create()` already failed and deleted its own claim.
        return null;
      }
      return originalSet(...(args as [string, string, ...Array<string | number>]));
    });

    const create = vi.fn(async () => certificate());
    const result = await service.executeIssueIdempotent(userId, idempotencyKey, bodyHash, create);

    // 1: the lost `SET … NX`. 2: the re-attempted `SET … NX`, which wins this time.
    // 3: storing the final response once `create` resolves.
    expect(setCalls).toBe(3);
    expect(create).toHaveBeenCalledOnce();
    expect(certificateSchema.parse(result)).toEqual(result);
  });
});

describe('CertificatesIdempotencyService wait timeout', () => {
  it('throws IDEMPOTENCY_IN_PROGRESS when the final body never arrives, for a matching bodyHash', async () => {
    vi.useFakeTimers();
    const redis = new MemoryRedis();
    const service = new CertificatesIdempotencyService(redis as never);
    const userId = 'teacher-timeout';
    const idempotencyKey = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const bodyHash = hashIdempotencyBody({ userId: 'student-1', title: 'Title' });
    const key = `kh:idempotency:certificates:${userId}:${idempotencyKey}`;

    await redis.set(key, JSON.stringify({ bodyHash }), 'EX', 900);

    const assertion = expect(
      service.executeIssueIdempotent(userId, idempotencyKey, bodyHash, async () => certificate()),
    ).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
      details: { fields: [{ path: 'Idempotency-Key', code: 'IDEMPOTENCY_IN_PROGRESS' }] },
    });

    await vi.advanceTimersByTimeAsync(
      CERTIFICATE_ISSUE_IDEMPOTENCY_WAIT_TIMEOUT_MS +
        CERTIFICATE_ISSUE_IDEMPOTENCY_POLL_INTERVAL_MS,
    );

    await assertion;

    vi.useRealTimers();
  });
});
