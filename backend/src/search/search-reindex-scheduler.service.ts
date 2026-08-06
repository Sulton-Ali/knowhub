import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';

import { SearchReindexQueueService } from './search-reindex-queue.service';

/** Worker-only: nightly `search.reindex` full rebuild + atomic swap (ADR-002). */
@Injectable()
export class SearchReindexSchedulerService implements OnModuleInit {
  private readonly logger = new Logger(SearchReindexSchedulerService.name);

  constructor(private readonly queueService: SearchReindexQueueService) {}

  async onModuleInit(): Promise<void> {
    await this.queueService.ensureScheduledReindex();
    this.logger.log('search_reindex_nightly_scheduled');
  }
}
