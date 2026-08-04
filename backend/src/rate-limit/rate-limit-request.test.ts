import { describe, expect, it } from 'vitest';

import { resolveDefaultRateLimitTracker, type RateLimitAwareRequest } from './rate-limit-request';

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
