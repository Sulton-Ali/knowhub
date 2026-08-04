import { describe, expect, it } from 'vitest';

import {
  resolveDefaultRateLimitTracker,
  resolveIpRateLimitTracker,
  type RateLimitAwareRequest,
} from './rate-limit-request';

describe('resolveDefaultRateLimitTracker', () => {
  it('keys anonymous traffic by IP', async () => {
    const tracker = await resolveDefaultRateLimitTracker(
      {
        ip: '198.51.100.2',
        ips: [],
        headers: {},
      } as unknown as RateLimitAwareRequest,
      undefined,
    );
    expect(tracker).toBe('ip:198.51.100.2');
  });

  it('keys authenticated traffic by user id when knowHubUserId is set', async () => {
    const tracker = await resolveDefaultRateLimitTracker(
      {
        knowHubUserId: 'user_abc',
        ip: '198.51.100.2',
        ips: [],
        headers: {},
      } as unknown as RateLimitAwareRequest,
      undefined,
    );
    expect(tracker).toBe('user:user_abc');
  });
});

describe('resolveIpRateLimitTracker', () => {
  it('keys by IP even when knowHubUserId is present (certificate verify bucket)', () => {
    const tracker = resolveIpRateLimitTracker({
      knowHubUserId: 'user_abc',
      ip: '203.0.113.44',
      ips: [],
    } as unknown as RateLimitAwareRequest);
    expect(tracker).toBe('ip:203.0.113.44');
  });
});
