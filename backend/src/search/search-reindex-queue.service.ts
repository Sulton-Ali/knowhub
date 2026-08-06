import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import type { Queue } from 'bullmq';

import {
  SEARCH_REINDEX_INTERVAL_MS,
  SEARCH_REINDEX_JOB_NAME,
  SEARCH_REINDEX_QUEUE,
  SEARCH_REINDEX_SWEEP_JOB_ID,
} from './search-reindex.constants';
import { searchReindexJobPayloadSchema, type SearchReindexJobPayload } from './search-reindex.job';

@Injectable()
export class SearchReindexQueueService {
  private readonly logger = new Logger(SearchReindexQueueService.name);

  constructor(
    @InjectQueue(SEARCH_REINDEX_QUEUE)
    private readonly searchReindexQueue: Queue<SearchReindexJobPayload>,
  ) {}

  /** Registers the nightly full rebuild (self-healing backstop per ADR-002). */
  async ensureScheduledReindex(): Promise<void> {
    const data = searchReindexJobPayloadSchema.parse({});
    await this.searchReindexQueue.upsertJobScheduler(
      SEARCH_REINDEX_SWEEP_JOB_ID,
      { every: SEARCH_REINDEX_INTERVAL_MS },
      {
        name: SEARCH_REINDEX_JOB_NAME,
        data,
        opts: {
          removeOnComplete: 50,
          removeOnFail: 100,
        },
      },
    );
    this.logger.debug(`search_reindex_scheduler_every_ms=${SEARCH_REINDEX_INTERVAL_MS}`);
  }
}
