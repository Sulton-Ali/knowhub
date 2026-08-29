import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';

import { DbModule } from '../db/db.module';
import { LEADERBOARD_MATERIALISE_QUEUE } from './leaderboard.constants';
import { LeaderboardQueueService } from './leaderboard-queue.service';
import { LeaderboardMaterialiseRepository } from './leaderboard-materialise.repository';
import { LeaderboardMaterialiseService } from './leaderboard-materialise.service';
import { LeaderboardReadRepository } from './leaderboard-read.repository';
import { LeaderboardController } from './leaderboard.controller';
import { LeaderboardService } from './leaderboard.service';
import { SCORING_REBUILD_QUEUE } from './scoring-rebuild.constants';
import { ScoringRebuildQueueService } from './scoring-rebuild-queue.service';
import { ScoringRebuildRepository } from './scoring-rebuild.repository';
import { ScoringRebuildService } from './scoring-rebuild.service';
import { ScoringController } from './scoring.controller';
import { ScoringRepository } from './scoring.repository';
import { ScoringService } from './scoring.service';

/**
 * `GET /me/stats` / `GET /me/points` / `GET /leaderboard` (this module's controllers)
 * plus the `scoring.rebuild` and `leaderboard.materialise` queue registrations and their
 * producers (`ScoringRebuildQueueService`, `LeaderboardQueueService`) — mirrors
 * `media.module.ts`'s split with `media-worker.module.ts`: both queues are registered
 * HERE, in the module the API process loads, so an ad hoc enqueue is reachable from the
 * API process without depending on the worker module. `ScoringRebuildProcessor` and
 * `LeaderboardProcessor` (the consumers) are NOT registered here — they live in
 * `ScoringWorkerModule`, imported only from the worker entrypoint, same reasoning as every
 * other `@Processor` in this codebase (a queue consumer must not run inside the HTTP API
 * process).
 */
@Module({
  imports: [
    DbModule,
    BullModule.registerQueue({
      name: SCORING_REBUILD_QUEUE,
    }),
    BullModule.registerQueue({
      name: LEADERBOARD_MATERIALISE_QUEUE,
    }),
  ],
  controllers: [ScoringController, LeaderboardController],
  providers: [
    ScoringRepository,
    ScoringService,
    ScoringRebuildRepository,
    ScoringRebuildService,
    ScoringRebuildQueueService,
    LeaderboardReadRepository,
    LeaderboardService,
    LeaderboardMaterialiseRepository,
    LeaderboardMaterialiseService,
    LeaderboardQueueService,
  ],
  exports: [
    ScoringRebuildQueueService,
    ScoringRebuildRepository,
    ScoringRebuildService,
    LeaderboardQueueService,
    LeaderboardMaterialiseRepository,
    LeaderboardMaterialiseService,
  ],
})
export class ScoringModule {}
