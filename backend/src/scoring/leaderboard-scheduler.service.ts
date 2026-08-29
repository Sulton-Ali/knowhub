import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';

import { LeaderboardQueueService } from './leaderboard-queue.service';

/** Worker-only: hourly `leaderboard.materialise` sweep (docs/05-API.md § Scoring and
 * gamification — mirrors `ScoringRebuildSchedulerService` exactly). */
@Injectable()
export class LeaderboardSchedulerService implements OnModuleInit {
  private readonly logger = new Logger(LeaderboardSchedulerService.name);

  constructor(private readonly queueService: LeaderboardQueueService) {}

  async onModuleInit(): Promise<void> {
    await this.queueService.ensureScheduledMaterialise();
    this.logger.log('leaderboard_materialise_hourly_scheduled');
  }
}
