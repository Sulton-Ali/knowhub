import { HealthIndicatorService } from '@nestjs/terminus';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { HEALTH_PROBE_DEADLINE_MS } from './health-probe-deadline';
import { MinioHealthIndicator } from './minio.health-indicator';

const listBuckets = vi.fn<() => Promise<unknown>>();

vi.mock('minio', () => ({
  Client: class MockClient {
    listBuckets = listBuckets;
  },
}));

describe('MinioHealthIndicator', () => {
  let indicator: MinioHealthIndicator;

  beforeEach(() => {
    listBuckets.mockReset();
    const health = new HealthIndicatorService();
    const config = {
      get: (key: string) => {
        const values: Record<string, string> = {
          S3_ENDPOINT: 'http://localhost:9000',
          S3_ACCESS_KEY: 'knowhub',
          S3_SECRET_KEY: 'knowhub-dev-secret',
        };
        return values[key];
      },
    };
    indicator = new MinioHealthIndicator(health, config as never);
  });

  it('returns down with an opaque reason when listBuckets hangs past the probe deadline', async () => {
    listBuckets.mockImplementation(() => new Promise(() => undefined));

    const started = Date.now();
    const result = await indicator.ping();
    const elapsed = Date.now() - started;

    expect(elapsed).toBeLessThan(HEALTH_PROBE_DEADLINE_MS + 500);
    expect(result).toEqual({
      minio: { status: 'down', message: 'minio_unreachable' },
    });
  });
});
