import { describe, expect, it } from 'vitest';

import { buildRateLimitStorageKey } from './rate-limit-key';

describe('buildRateLimitStorageKey', () => {
  it('shares one default bucket across routes for the same tracker', () => {
    const tracker = 'ip:203.0.113.1';
    expect(buildRateLimitStorageKey('default', tracker, '/v1/content')).toBe(
      buildRateLimitStorageKey('default', tracker, '/v1/search'),
    );
  });

  it('isolates named throttlers from default and from each other', () => {
    const tracker = 'ip:203.0.113.1';
    const defaultKey = buildRateLimitStorageKey('default', tracker, '/v1/search');
    const searchKey = buildRateLimitStorageKey('search', tracker, '/v1/search');
    const submitKey = buildRateLimitStorageKey('attemptSubmit', tracker, '/v1/attempts/abc/submit');

    expect(searchKey).not.toBe(defaultKey);
    expect(submitKey).not.toBe(defaultKey);
    expect(submitKey).not.toBe(searchKey);
  });
});
