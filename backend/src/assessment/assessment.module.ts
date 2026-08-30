import { forwardRef, Module } from '@nestjs/common';

import { DbModule } from '../db/db.module';
import { ModerationModule } from '../moderation/moderation.module';
import { AssessmentAttemptSafeRepository } from './assessment-attempt-safe.repository';
import { AssessmentModerationReadService } from './assessment-moderation-read.service';
import { AssessmentSnapshotSourceRepository } from './assessment-snapshot-source.repository';
import { AssessmentRepository } from './assessment.repository';
import { AssessmentService } from './assessment.service';
import { QuestionBanksController } from './question-banks.controller';
import { QuestionsController } from './questions.controller';
import { QuestionBankImportService } from './question-bank-import.service';
import { TestAnalyticsRepository } from './test-analytics.repository';
import { TestAnalyticsService } from './test-analytics.service';
import { TestsController } from './tests.controller';

@Module({
  // `forwardRef` — `TestsController#publish` calls `ModerationService` directly (owner
  // ruling, 2026-08-29 — see `ModerationModule`'s doc comment for the cycle rationale).
  imports: [DbModule, forwardRef(() => ModerationModule)],
  controllers: [QuestionBanksController, QuestionsController, TestsController],
  providers: [
    AssessmentRepository,
    AssessmentAttemptSafeRepository,
    AssessmentSnapshotSourceRepository,
    AssessmentModerationReadService,
    AssessmentService,
    QuestionBankImportService,
    TestAnalyticsRepository,
    TestAnalyticsService,
  ],
  // AssessmentRepository is NOT exported: it is the authoring write path, the only place
  // an option's correctness flag and a short-answer key can legitimately be written or
  // read, and some of its reads are bare select()s (house style there, allow-listed for
  // that path — see scripts/guards.sh). Not exporting means no other module — attempts
  // included — can get it injected, full stop; that is a structural guarantee a comment
  // on the method is not. AssessmentAttemptSafeRepository is safe by construction (every
  // query is an explicit projection that omits every secret column) and stays exported —
  // T4 (attempts module) needs it to read the live question bank when starting an
  // attempt. AssessmentSnapshotSourceRepository is NOT safe by construction (it exists
  // specifically to read the live correctness flag and short-answer key) — it is exported anyway,
  // narrowly, because T4's attempt-start service is the one legitimate caller that needs
  // the real values to freeze them; nothing else in the codebase has a reason to import
  // AssessmentModule for this provider. AssessmentModerationReadService (P7-T14) is
  // exported the same narrow way — it takes AssessmentRepository as a module-internal
  // dependency and hands ModerationModule only the one moderator-facing read, kept out of
  // AssessmentService (and off scripts/guards.sh's whole-file allow-list for this module)
  // so the answer-secrecy grep stays live over it.
  exports: [
    AssessmentService,
    AssessmentAttemptSafeRepository,
    AssessmentSnapshotSourceRepository,
    AssessmentModerationReadService,
  ],
})
export class AssessmentModule {}
