import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import type { Job } from 'bullmq';

import { SEARCH_REINDEX_QUEUE } from './search-reindex.constants';
import { searchReindexJobPayloadSchema, type SearchReindexJobPayload } from './search-reindex.job';
import { SearchReindexService } from './search-reindex.service';

@Processor(SEARCH_REINDEX_QUEUE)
export class SearchReindexProcessor extends WorkerHost {
  private readonly logger = new Logger(SearchReindexProcessor.name);

  constructor(private readonly searchReindexService: SearchReindexService) {
    super();
  }

  async process(job: Job<SearchReindexJobPayload>): Promise<void> {
    searchReindexJobPayloadSchema.parse(job.data);
    const result = await this.searchReindexService.reindexOnce();
    this.logger.log(
      `search_reindex_complete indexesSwapped=${result.indexesSwapped} (jobId=${job.id ?? 'unknown'})`,
    );
  }
}
