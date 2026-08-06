import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import {
  HealthCheck,
  type HealthCheckResult,
  HealthCheckService,
  type HealthIndicatorResult,
} from '@nestjs/terminus';

import { Public } from '../auth/decorators/public.decorator';
import { MeilisearchHealthIndicator } from './meilisearch.health-indicator';
import { MinioHealthIndicator } from './minio.health-indicator';
import { PostgresHealthIndicator } from './postgres.health-indicator';
import { RedisHealthIndicator } from './redis.health-indicator';

/**
 * Folds the Meilisearch probe into `details` without letting it affect `status`,
 * `info` or `error` — a Meilisearch outage degrades search, it never fails readiness
 * (ADR-002, `03-ARCHITECTURE.md` § Degraded mode).
 */
function withMeilisearch(
  result: HealthCheckResult,
  meilisearch: HealthIndicatorResult,
): HealthCheckResult {
  return { ...result, details: { ...result.details, ...meilisearch } };
}

@Controller('health')
export class HealthController {
  constructor(
    private readonly health: HealthCheckService,
    private readonly postgres: PostgresHealthIndicator,
    private readonly redis: RedisHealthIndicator,
    private readonly minio: MinioHealthIndicator,
    private readonly meilisearch: MeilisearchHealthIndicator,
  ) {}

  @Public()
  @Get('live')
  @HealthCheck()
  live() {
    return this.health.check([
      () =>
        Promise.resolve({
          process: { status: 'up' },
        }),
    ]);
  }

  @Public()
  @Get('ready')
  @HealthCheck()
  async ready() {
    // Started concurrently with the critical checks below — Meilisearch never adds its
    // probe deadline on top of theirs, it only ever races them.
    const meilisearchPromise = this.meilisearch.ping();
    // A rejection handler goes on unconditionally, right away — independent of which exit
    // path below runs. Only two of three paths await this promise; without this, the third
    // (a non-ServiceUnavailableException rethrow) would leave it unhandled. The awaits below
    // still observe and use the real resolution/rejection; this only prevents the leak.
    meilisearchPromise.catch(() => {});

    try {
      const result = await this.health.check([
        () => this.postgres.ping(),
        () => this.redis.ping(),
        () => this.minio.ping(),
      ]);
      return withMeilisearch(result, await meilisearchPromise);
    } catch (error) {
      if (error instanceof ServiceUnavailableException) {
        throw new ServiceUnavailableException(
          withMeilisearch(error.getResponse() as HealthCheckResult, await meilisearchPromise),
        );
      }
      throw error;
    }
  }
}
