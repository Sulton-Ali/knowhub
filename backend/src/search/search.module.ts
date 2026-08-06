import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { DbModule } from '../db/db.module';
import type { Env } from '../config/env.schema';
import { MEILISEARCH_CLIENT } from './meilisearch.client';
import { MeilisearchAdapter } from './meilisearch.adapter';
import { PostgresFallbackAdapter } from './postgres-fallback.adapter';
import { SearchBootstrapService, meilisearchClientFactory } from './search-bootstrap.service';
import { SearchCircuitBreaker } from './search-circuit-breaker';
import { SearchController } from './search.controller';
import { SearchOutboxModule } from './search-outbox.module';
import { SearchRepository } from './search.repository';
import { SEARCH_PORT } from './search.port';
import { SearchService } from './search.service';

@Module({
  imports: [DbModule, SearchOutboxModule],
  controllers: [SearchController],
  providers: [
    {
      provide: MEILISEARCH_CLIENT,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => meilisearchClientFactory(config),
    },
    SearchRepository,
    MeilisearchAdapter,
    PostgresFallbackAdapter,
    SearchCircuitBreaker,
    {
      provide: SEARCH_PORT,
      useExisting: SearchCircuitBreaker,
    },
    SearchService,
  ],
  exports: [MEILISEARCH_CLIENT, SearchOutboxModule],
})
export class SearchModule {}

/** Worker entrypoint only — bootstraps Meilisearch indexes on process start. */
@Module({
  imports: [SearchModule],
  providers: [SearchBootstrapService],
})
export class SearchWorkerModule {}
