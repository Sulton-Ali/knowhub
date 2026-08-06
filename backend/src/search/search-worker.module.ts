import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';

import { SEARCH_DRAIN_QUEUE } from './search-drain.constants';
import { SearchDrainModule } from './search-drain.module';
import { SearchDrainProcessor } from './search-drain.processor';
import { SearchDrainSchedulerService } from './search-drain-scheduler.service';
import { SEARCH_REINDEX_QUEUE } from './search-reindex.constants';
import { SearchReindexModule } from './search-reindex.module';
import { SearchReindexProcessor } from './search-reindex.processor';
import { SearchReindexSchedulerService } from './search-reindex-scheduler.service';
import { SearchBootstrapService } from './search-bootstrap.service';
import { SearchModule } from './search.module';

/** Worker entrypoint only — bootstraps Meilisearch indexes and drains the search outbox. */
@Module({
  imports: [
    SearchModule,
    SearchDrainModule,
    SearchReindexModule,
    BullModule.registerQueue({
      name: SEARCH_DRAIN_QUEUE,
    }),
    BullModule.registerQueue({
      name: SEARCH_REINDEX_QUEUE,
    }),
  ],
  providers: [
    SearchBootstrapService,
    SearchDrainProcessor,
    SearchDrainSchedulerService,
    SearchReindexProcessor,
    SearchReindexSchedulerService,
  ],
})
export class SearchWorkerModule {}
