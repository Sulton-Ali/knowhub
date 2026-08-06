import { describe, expect, it, vi } from 'vitest';

import type { SearchPort, SearchPortQuery, SearchPortResult } from './search.port';
import { SearchCircuitBreaker } from './search-circuit-breaker';

function createBreaker(meili: SearchPort, fallback: SearchPort): SearchCircuitBreaker {
  return new SearchCircuitBreaker(meili as never, fallback as never);
}

function baseQuery(): SearchPortQuery {
  return {
    q: 'kitob',
    locale: 'uz',
    limit: 10,
    offset: 0,
    highlight: true,
    authenticated: false,
  };
}

describe('SearchCircuitBreaker', () => {
  it('falls back with degraded results when Meilisearch errors', async () => {
    const meili: SearchPort = {
      search: vi.fn(async () => {
        throw new Error('connection refused');
      }),
    };
    const fallbackResult: SearchPortResult = {
      hits: [],
      totalHits: 0,
      degraded: true,
    };
    const fallback: SearchPort = {
      search: vi.fn(async () => fallbackResult),
    };

    const breaker = createBreaker(meili, fallback);

    const result = await breaker.search(baseQuery());
    expect(result.degraded).toBe(true);
    expect(fallback.search).toHaveBeenCalledOnce();
  });

  it('uses Meilisearch when healthy', async () => {
    const meiliResult: SearchPortResult = {
      hits: [],
      totalHits: 3,
      degraded: false,
    };
    const meili: SearchPort = {
      search: vi.fn(async () => meiliResult),
    };
    const fallback: SearchPort = {
      search: vi.fn(async () => {
        throw new Error('should not run');
      }),
    };

    const breaker = createBreaker(meili, fallback);
    const result = await breaker.search(baseQuery());
    expect(result).toEqual(meiliResult);
    expect(fallback.search).not.toHaveBeenCalled();
  });

  it('skips Meilisearch while the circuit is open', async () => {
    const meili: SearchPort = {
      search: vi.fn(async () => {
        throw new Error('down');
      }),
    };
    const fallback: SearchPort = {
      search: vi.fn(async () => ({ hits: [], totalHits: 0, degraded: true })),
    };

    const breaker = createBreaker(meili, fallback);

    await breaker.search(baseQuery());
    await breaker.search(baseQuery());

    expect(meili.search).toHaveBeenCalledOnce();
    expect(fallback.search).toHaveBeenCalledTimes(2);
  });
});
