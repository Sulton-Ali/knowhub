import { describe, expect, it } from 'vitest';

import { getClientIp } from './client-ip';

describe('getClientIp', () => {
  it('uses the leftmost X-Forwarded-For hop when present', () => {
    const ip = getClientIp({
      ip: '10.0.0.1',
      ips: [],
      headers: { 'x-forwarded-for': '203.0.113.5, 10.0.0.1' },
    });
    expect(ip).toBe('203.0.113.5');
  });

  it('falls back to req.ip when no forwarded header', () => {
    const ip = getClientIp({
      ip: '192.168.1.10',
      ips: [],
      headers: {},
    });
    expect(ip).toBe('192.168.1.10');
  });
});
