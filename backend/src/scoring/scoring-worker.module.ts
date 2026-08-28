import { Module } from '@nestjs/common';

import { ScoringModule } from './scoring.module';
import { ScoringRebuildProcessor } from './scoring-rebuild.processor';

/** BullMQ consumer for `scoring.rebuild` — import only from the worker entrypoint. */
@Module({
  imports: [ScoringModule],
  providers: [ScoringRebuildProcessor],
})
export class ScoringWorkerModule {}
