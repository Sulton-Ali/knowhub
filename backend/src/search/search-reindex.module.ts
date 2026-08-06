import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';

import { DbModule } from '../db/db.module';
import { SEARCH_REINDEX_QUEUE } from './search-reindex.constants';
import { SearchDrainDocumentBuilder } from './search-drain-document.builder';
import { SearchReindexQueueService } from './search-reindex-queue.service';
import { SearchReindexService } from './search-reindex.service';
import { SearchModule } from './search.module';

@Module({
  imports: [
    DbModule,
    SearchModule,
    BullModule.registerQueue({
      name: SEARCH_REINDEX_QUEUE,
    }),
  ],
  providers: [SearchDrainDocumentBuilder, SearchReindexService, SearchReindexQueueService],
  exports: [SearchReindexService, SearchReindexQueueService],
})
export class SearchReindexModule {}
