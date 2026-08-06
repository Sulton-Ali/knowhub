import { HealthIndicatorService } from '@nestjs/terminus';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { HEALTH_PROBE_DEADLINE_MS } from './health-probe-deadline';
import { MeilisearchHealthIndicator } from './meilisearch.health-indicator';

const health = vi.fn<() => Promise<unknown>>();
const construct = vi.fn<(...args: unknown[]) => void>();

vi.mock('meilisearch', () => ({
  Meilisearch: class MockMeilisearch {
    health = health;
    constructor(...args: unknown[]) {
      construct(...args);
    }
  },
}));

describe('MeilisearchHealthIndicator', () => {
  let indicator: MeilisearchHealthIndicator;

  beforeEach(() => {
    health.mockReset();
    construct.mockReset();
    const healthIndicatorService = new HealthIndicatorService();
    const config = {
      get: (key: string) => {
        const values: Record<string, string> = {
          MEILI_URL: 'http://localhost:7700',
          MEILI_MASTER_KEY: 'knowhub-dev-master-key-min-16-bytes',
        };
        return values[key];
      },
    };
    indicator = new MeilisearchHealthIndicator(healthIndicatorService, config as never);
  });

  it('returns up when Meilisearch responds healthy', async () => {
    health.mockResolvedValue({ status: 'available' });

    const result = await indicator.ping();

    expect(result).toEqual({ meilisearch: { status: 'up' } });
  });

  it('returns down with an opaque reason when health hangs past the probe deadline', async () => {
    health.mockImplementation(() => new Promise(() => undefined));

    const started = Date.now();
    const result = await indicator.ping();
    const elapsed = Date.now() - started;

    expect(elapsed).toBeLessThan(HEALTH_PROBE_DEADLINE_MS + 500);
    expect(result).toEqual({
      meilisearch: { status: 'down', message: 'meilisearch_unreachable' },
    });
  });

  it('resolves to down, never rejects, when the client constructor throws (e.g. a malformed MEILI_URL)', async () => {
    // `new Meilisearch(...)` does a synchronous `new URL(host)` internally and throws for a
    // malformed host. `ping()`'s contract is "always resolves to up/down" — that must hold
    // regardless of what else validates `MEILI_URL`'s shape.
    construct.mockImplementation(() => {
      throw new TypeError('Invalid URL');
    });

    await expect(indicator.ping()).resolves.toEqual({
      meilisearch: { status: 'down', message: 'meilisearch_unreachable' },
    });
  });
});
