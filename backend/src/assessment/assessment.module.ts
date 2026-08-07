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
  exports: [AssessmentService, AssessmentRepository, AssessmentAttemptSafeRepository],
})
export class AssessmentModule {}
