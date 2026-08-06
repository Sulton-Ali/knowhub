import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import type { Job } from 'bullmq';

import { SEARCH_DRAIN_QUEUE } from './search-drain.constants';
import { searchDrainJobPayloadSchema, type SearchDrainJobPayload } from './search-drain.job';
import { SearchDrainService } from './search-drain.service';

@Processor(SEARCH_DRAIN_QUEUE)
export class SearchDrainProcessor extends WorkerHost {
  private readonly logger = new Logger(SearchDrainProcessor.name);

  constructor(private readonly searchDrainService: SearchDrainService) {
    super();
  }

  async process(job: Job<SearchDrainJobPayload>): Promise<void> {
    searchDrainJobPayloadSchema.parse(job.data);
    const result = await this.searchDrainService.drainOnce();
    if (result.claimed > 0) {
      this.logger.log(
        `Drained search_outbox claimed=${result.claimed} deleted=${result.deleted} (jobId=${job.id ?? 'unknown'})`,
      );
    }
  }
}
