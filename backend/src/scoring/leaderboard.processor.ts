import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import type { Job } from 'bullmq';

import { LEADERBOARD_MATERIALISE_QUEUE } from './leaderboard.constants';
import {
  leaderboardMaterialiseJobPayloadSchema,
  type LeaderboardMaterialiseJobPayload,
} from './leaderboard.job';
import { LeaderboardMaterialiseService } from './leaderboard-materialise.service';

@Processor(LEADERBOARD_MATERIALISE_QUEUE)
export class LeaderboardProcessor extends WorkerHost {
  private readonly logger = new Logger(LeaderboardProcessor.name);

  constructor(private readonly materialiseService: LeaderboardMaterialiseService) {
    super();
  }

  async process(job: Job<LeaderboardMaterialiseJobPayload>): Promise<void> {
    leaderboardMaterialiseJobPayloadSchema.parse(job.data);
    const result = await this.materialiseService.materialise();
    this.logger.log(
      `leaderboard_materialise_complete rowsWritten=${result.rowsWritten} (jobId=${job.id ?? 'unknown'})`,
    );
  }
}
