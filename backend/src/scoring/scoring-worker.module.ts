import { Module } from '@nestjs/common';

import { ScoringModule } from './scoring.module';
import { ScoringRebuildProcessor } from './scoring-rebuild.processor';
import { ScoringRebuildSchedulerService } from './scoring-rebuild-scheduler.service';

/** BullMQ consumer for `scoring.rebuild` — import only from the worker entrypoint. Also
 * registers the nightly full-rebuild scheduler (worker-only, same as `AttemptsSweepScheduler
 * Service` / `SearchDrainSchedulerService` / `LibraryLinkcheckSchedulerService`). */
@Module({
  imports: [ScoringModule],
  providers: [ScoringRebuildProcessor, ScoringRebuildSchedulerService],
})
export class ScoringWorkerModule {}
