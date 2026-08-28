import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';

import { ScoringRebuildQueueService } from './scoring-rebuild-queue.service';

/** Worker-only: nightly `scoring.rebuild` full-rebuild sweep (self-heals any drift between
 * `user_stats` and its source tables — see `SCORING_REBUILD_CRON_PATTERN`'s doc comment). */
@Injectable()
export class ScoringRebuildSchedulerService implements OnModuleInit {
  private readonly logger = new Logger(ScoringRebuildSchedulerService.name);

  constructor(private readonly queueService: ScoringRebuildQueueService) {}

  async onModuleInit(): Promise<void> {
    await this.queueService.ensureScheduledFullRebuild();
    this.logger.log('scoring_rebuild_nightly_scheduled');
  }
}
