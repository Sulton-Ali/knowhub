import { Module } from '@nestjs/common';

import { AssessmentModule } from '../assessment/assessment.module';
import { DbModule } from '../db/db.module';
import { AttemptsAnswersController } from './attempts-answers.controller';
import { AttemptsAnswersRepository } from './attempts-answers.repository';
import { AttemptsAnswersService } from './attempts-answers.service';
import { AttemptsGradingRepository } from './attempts-grading.repository';
import { AttemptsResumeController } from './attempts-resume.controller';
import { AttemptsResumeService } from './attempts-resume.service';
import { AttemptsSnapshotWriteRepository } from './attempts-snapshot-write.repository';
import { AttemptsStartController } from './attempts-start.controller';
import { AttemptsStartRepository } from './attempts-start.repository';
import { AttemptsStartService } from './attempts-start.service';
import { AttemptsRepository } from './attempts.repository';

/**
 * Shell for the attempt lifecycle module (ADR-007). T3 built the repository split that
 * makes answer secrecy structural; T4 added attempt start; T5 adds answer upsert and
 * resume. Submit and grading land in T6.
 *
 * `AssessmentModule` is imported for `AssessmentAttemptSafeRepository` (the live question
 * bank, safe) and `AssessmentSnapshotSourceRepository` (the live correctness flag and
 * short-answer key, secret — exported narrowly for this module's start service only, see
 * `AssessmentModule`'s own header).
 *
 * Only `AttemptsRepository` (attempt-safe, structurally cannot return a secret column) and
 * the controllers/services built on top of it
 * (`AttemptsStartService`/`AttemptsStartController`,
 * `AttemptsAnswersService`/`AttemptsAnswersController`,
 * `AttemptsResumeService`/`AttemptsResumeController`) are exported/registered as the public
 * surface. `AttemptsGradingRepository`, `AttemptsSnapshotWriteRepository`,
 * `AttemptsStartRepository` and `AttemptsAnswersRepository` stay unexported — nothing
 * outside this module has a legitimate reason to inject any of them, and not exporting is a
 * structural constraint a comment is not.
 */
@Module({
  imports: [DbModule, AssessmentModule],
  controllers: [AttemptsStartController, AttemptsAnswersController, AttemptsResumeController],
  providers: [
    AttemptsRepository,
    AttemptsGradingRepository,
    AttemptsSnapshotWriteRepository,
    AttemptsStartRepository,
    AttemptsStartService,
    AttemptsAnswersRepository,
    AttemptsAnswersService,
    AttemptsResumeService,
  ],
  exports: [AttemptsRepository],
})
export class AttemptsModule {}
