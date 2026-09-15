import { randomUuidV4 } from './random-uuid';
import {
  _resetSubmitIdempotencyKeysForTest,
  getSubmitIdempotencyKey,
} from './submit-idempotency-key';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe('randomUuidV4', () => {
  it('produces an RFC 4122 v4-shaped uuid', () => {
    expect(randomUuidV4()).toMatch(UUID_RE);
  });

  it('does not produce the same value twice in a row', () => {
    // Not a proof of randomness, just a sanity check the bytes are re-rolled per call.
    const seen = new Set(Array.from({ length: 20 }, () => randomUuidV4()));
    expect(seen.size).toBe(20);
  });
});

describe('getSubmitIdempotencyKey', () => {
  afterEach(() => {
    _resetSubmitIdempotencyKeysForTest();
  });

  it('mints a uuid-shaped key', () => {
    expect(getSubmitIdempotencyKey('attempt-1')).toMatch(UUID_RE);
  });

  it('reuses the same key for the same attemptId on a later call — a retry replays it', () => {
    const first = getSubmitIdempotencyKey('attempt-1');
    const second = getSubmitIdempotencyKey('attempt-1');
    expect(second).toBe(first);
  });

  it('mints a different key for a different attemptId', () => {
    const a = getSubmitIdempotencyKey('attempt-1');
    const b = getSubmitIdempotencyKey('attempt-2');
    expect(a).not.toBe(b);
  });
});
