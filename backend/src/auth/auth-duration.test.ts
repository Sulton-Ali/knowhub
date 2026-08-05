import { describe, expect, it } from 'vitest';

import { parseDurationToSeconds } from './auth-duration';

describe('parseDurationToSeconds', () => {
  it('parses minute and day env TTL strings', () => {
    expect(parseDurationToSeconds('15m')).toBe(900);
    expect(parseDurationToSeconds('30d')).toBe(2_592_000);
  });
});
