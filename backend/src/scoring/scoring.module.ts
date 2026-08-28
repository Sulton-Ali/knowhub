import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';

import { DbModule } from '../db/db.module';
import { SCORING_REBUILD_QUEUE } from './scoring-rebuild.constants';
import { ScoringRebuildQueueService } from './scoring-rebuild-queue.service';
import { ScoringRebuildRepository } from './scoring-rebuild.repository';
import { ScoringRebuildService } from './scoring-rebuild.service';
import { ScoringController } from './scoring.controller';
import { ScoringRepository } from './scoring.repository';
import { ScoringService } from './scoring.service';

/**
 * `GET /me/stats` / `GET /me/points` (this module's controller) plus the `scoring.rebuild`
 * queue registration and its producer (`ScoringRebuildQueueService`) — mirrors
 * `media.module.ts`'s split with `media-worker.module.ts`: the queue is registered HERE, in
 * the module the API process loads, so `ScoringRebuildQueueService.enqueueUserRebuild` is
 * reachable from a future grading call site without that call site depending on the worker
 * module. `ScoringRebuildProcessor` (the consumer) is NOT registered here — it lives in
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
  ],
  controllers: [ScoringController],
  providers: [
    ScoringRepository,
    ScoringService,
    ScoringRebuildRepository,
    ScoringRebuildService,
    ScoringRebuildQueueService,
  ],
  exports: [ScoringRebuildQueueService, ScoringRebuildRepository, ScoringRebuildService],
})
export class ScoringModule {}
