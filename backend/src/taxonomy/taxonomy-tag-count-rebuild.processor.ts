import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import type { Job } from 'bullmq';

import { TAXONOMY_TAG_COUNT_REBUILD_QUEUE } from './taxonomy-tag-count-rebuild.constants';
import {
  taxonomyTagCountRebuildJobPayloadSchema,
  type TaxonomyTagCountRebuildJobPayload,
} from './taxonomy-tag-count-rebuild.job';
import { TaxonomyTagCountRebuildService } from './taxonomy-tag-count-rebuild.service';

@Processor(TAXONOMY_TAG_COUNT_REBUILD_QUEUE)
export class TaxonomyTagCountRebuildProcessor extends WorkerHost {
  private readonly logger = new Logger(TaxonomyTagCountRebuildProcessor.name);

  constructor(private readonly rebuildService: TaxonomyTagCountRebuildService) {
    super();
  }

  async process(job: Job<TaxonomyTagCountRebuildJobPayload>): Promise<void> {
    taxonomyTagCountRebuildJobPayloadSchema.parse(job.data);
    await this.rebuildService.rebuildAll();
    this.logger.log(`Rebuilt tag usage counts (jobId=${job.id ?? 'unknown'})`);
  }
}
