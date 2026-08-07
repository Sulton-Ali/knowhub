import { Module } from '@nestjs/common';

import { DbModule } from '../db/db.module';
import { AssessmentAttemptSafeRepository } from './assessment-attempt-safe.repository';
import { AssessmentRepository } from './assessment.repository';
import { AssessmentService } from './assessment.service';
import { QuestionBanksController } from './question-banks.controller';
import { QuestionsController } from './questions.controller';
import { QuestionBankImportService } from './question-bank-import.service';
import { TestsController } from './tests.controller';

@Module({
  imports: [DbModule],
  controllers: [QuestionBanksController, QuestionsController, TestsController],
  providers: [
    AssessmentRepository,
    AssessmentAttemptSafeRepository,
    AssessmentService,
    QuestionBankImportService,
  ],
  // AssessmentRepository is NOT exported: it is the authoring write path, the only place
  // an option's correctness flag and a short-answer key can legitimately be written or
  // read, and some of its reads are bare select()s (house style there, allow-listed for
  // that path — see scripts/guards.sh). Not exporting means no other module — attempts
  // included — can get it injected, full stop; that is a structural guarantee a comment
  // on the method is not. AssessmentAttemptSafeRepository is safe by construction (every
  // query is an explicit projection that omits every secret column) and stays exported —
  // T4 (attempts module) needs it to read the live question bank when starting an
  // attempt.
  exports: [AssessmentService, AssessmentAttemptSafeRepository],
})
export class AssessmentModule {}
