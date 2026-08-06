import { Module } from '@nestjs/common';
import { TerminusModule } from '@nestjs/terminus';

import { HealthController } from './health.controller';
import { MeilisearchHealthIndicator } from './meilisearch.health-indicator';
import { MinioHealthIndicator } from './minio.health-indicator';
import { PostgresHealthIndicator } from './postgres.health-indicator';
import { RedisHealthIndicator } from './redis.health-indicator';

@Module({
  imports: [TerminusModule],
  controllers: [HealthController],
  providers: [
    PostgresHealthIndicator,
    RedisHealthIndicator,
    MinioHealthIndicator,
    MeilisearchHealthIndicator,
  ],
})
export class HealthModule {}
