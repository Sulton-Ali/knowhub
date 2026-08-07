import { Module } from '@nestjs/common';

import { DbModule } from '../db/db.module';
import { AttemptsGradingRepository } from './attempts-grading.repository';
import { AttemptsRepository } from './attempts.repository';

/**
 * Shell for the attempt lifecycle module (ADR-007). T3 builds the repository split that
 * makes answer secrecy structural; attempt start, answer capture, resume, submit and
 * grading (the service and controller layer) land in T4-T6.
 */
@Module({
  imports: [DbModule],
  providers: [AttemptsRepository, AttemptsGradingRepository],
  exports: [AttemptsRepository, AttemptsGradingRepository],
})
export class AttemptsModule {}
