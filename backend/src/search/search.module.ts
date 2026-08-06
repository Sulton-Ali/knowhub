import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import type { Env } from '../config/env.schema';
import { MEILISEARCH_CLIENT } from './meilisearch.client';
import { meilisearchClientFactory, SearchBootstrapService } from './search-bootstrap.service';
import { SearchOutboxWriter } from './search-outbox.writer';

@Module({
  providers: [
    SearchOutboxWriter,
    {
      provide: MEILISEARCH_CLIENT,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => meilisearchClientFactory(config),
    },
  ],
  exports: [MEILISEARCH_CLIENT, SearchOutboxWriter],
})
export class SearchModule {}

/** Worker entrypoint only — bootstraps Meilisearch indexes on process start. */
@Module({
  imports: [SearchModule],
  providers: [SearchBootstrapService],
})
export class SearchWorkerModule {}
