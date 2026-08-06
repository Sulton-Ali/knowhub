import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';

import { DbModule } from '../db/db.module';
import { SEARCH_DRAIN_QUEUE } from './search-drain.constants';
import { SearchDrainDocumentBuilder } from './search-drain-document.builder';
import { SearchDrainQueueService } from './search-drain-queue.service';
import { SearchDrainService } from './search-drain.service';
import { SearchModule } from './search.module';

@Module({
  imports: [
    DbModule,
    SearchModule,
    BullModule.registerQueue({
      name: SEARCH_DRAIN_QUEUE,
    }),
  ],
  providers: [SearchDrainDocumentBuilder, SearchDrainService, SearchDrainQueueService],
  exports: [SearchDrainService, SearchDrainQueueService],
})
export class SearchDrainModule {}
