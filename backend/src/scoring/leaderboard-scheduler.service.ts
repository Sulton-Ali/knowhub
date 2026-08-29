import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';

import { LeaderboardQueueService } from './leaderboard-queue.service';

/** Worker-only: hourly `leaderboard.materialise` sweep (docs/05-API.md § Scoring and
 * gamification — mirrors `ScoringRebuildSchedulerService` exactly). Also enqueues ONE ad
 * hoc run right after registering the schedule (2026-08-29 review, MINOR-6): without it,
 * `leaderboard_entries` stays empty from a fresh deploy until the first hourly tick fires,
 * and `LeaderboardQueueService.enqueueMaterialise` had no caller anywhere in the codebase. */
@Injectable()
export class LeaderboardSchedulerService implements OnModuleInit {
  private readonly logger = new Logger(LeaderboardSchedulerService.name);

  constructor(private readonly queueService: LeaderboardQueueService) {}

  async onModuleInit(): Promise<void> {
    await this.queueService.ensureScheduledMaterialise();
    await this.queueService.enqueueMaterialise();
    this.logger.log('leaderboard_materialise_hourly_scheduled');
  }
}
