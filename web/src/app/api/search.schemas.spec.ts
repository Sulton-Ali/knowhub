import { describe, expect, it } from 'vitest';

import { parseSearchResponse } from './search.schemas';

describe('parseSearchResponse', () => {
  it('parses meta.degraded when search falls back to Postgres', () => {
    const raw = {
      data: [],
      meta: { hasMore: false, totalHits: 0, degraded: true },
    };
    const result = parseSearchResponse(raw);
    expect(result.meta.degraded).toBe(true);
  });

  it('rejects a response missing totalHits', () => {
    const raw = { data: [], meta: { hasMore: false, degraded: false } };
    expect(() => parseSearchResponse(raw)).toThrow();
  });
});
