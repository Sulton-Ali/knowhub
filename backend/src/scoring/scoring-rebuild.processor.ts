import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import type { Job } from 'bullmq';

import { SCORING_REBUILD_QUEUE } from './scoring-rebuild.constants';
import {
  scoringRebuildJobPayloadSchema,
  type ScoringRebuildJobPayload,
} from './scoring-rebuild.job';
import { ScoringRebuildService } from './scoring-rebuild.service';

@Processor(SCORING_REBUILD_QUEUE)
export class ScoringRebuildProcessor extends WorkerHost {
  private readonly logger = new Logger(ScoringRebuildProcessor.name);

  constructor(private readonly rebuildService: ScoringRebuildService) {
    super();
  }

  async process(job: Job<ScoringRebuildJobPayload>): Promise<void> {
    const payload = scoringRebuildJobPayloadSchema.parse(job.data);
    const result = await this.rebuildService.rebuild(payload);
    this.logger.log(
      `scoring_rebuild_complete userId=${payload.userId ?? 'all'} usersUpdated=${result.usersUpdated} (jobId=${job.id ?? 'unknown'})`,
    );
  }
}
