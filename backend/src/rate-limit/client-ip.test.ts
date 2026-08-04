import { describe, expect, it } from 'vitest';

import { getClientIp } from './client-ip';

describe('getClientIp', () => {
  it('uses req.ip (trust-proxy aware) rather than parsing X-Forwarded-For directly', () => {
    const ip = getClientIp({
      ip: '203.0.113.5',
      ips: ['203.0.113.5', '10.0.0.1'],
    });
    expect(ip).toBe('203.0.113.5');
  });

  it('falls back to the first trusted proxy hop when req.ip is unset', () => {
    const ip = getClientIp({
      ip: undefined as unknown as string,
      ips: ['198.51.100.2'],
    });
    expect(ip).toBe('198.51.100.2');
  });
});
