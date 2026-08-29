import { Module } from '@nestjs/common';

import { LeaderboardProcessor } from './leaderboard.processor';
import { LeaderboardSchedulerService } from './leaderboard-scheduler.service';
import { ScoringModule } from './scoring.module';
import { ScoringRebuildProcessor } from './scoring-rebuild.processor';
import { ScoringRebuildSchedulerService } from './scoring-rebuild-scheduler.service';

/** BullMQ consumers for `scoring.rebuild` and `leaderboard.materialise` — import only from
 * the worker entrypoint. Also registers both schedulers (worker-only, same as
 * `AttemptsSweepSchedulerService` / `SearchDrainSchedulerService` /
 * `LibraryLinkcheckSchedulerService`). */
@Module({
  imports: [ScoringModule],
  providers: [
    ScoringRebuildProcessor,
    ScoringRebuildSchedulerService,
    LeaderboardProcessor,
    LeaderboardSchedulerService,
  ],
})
export class ScoringWorkerModule {}
