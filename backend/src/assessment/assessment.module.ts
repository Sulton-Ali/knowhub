import { Module } from '@nestjs/common';

import { DbModule } from '../db/db.module';
import { AssessmentRepository } from './assessment.repository';
import { AssessmentService } from './assessment.service';
import { QuestionBanksController } from './question-banks.controller';
import { QuestionsController } from './questions.controller';
import { TestsController } from './tests.controller';

@Module({
  imports: [DbModule],
  controllers: [QuestionBanksController, QuestionsController, TestsController],
  providers: [AssessmentRepository, AssessmentService],
  exports: [AssessmentService, AssessmentRepository],
})
export class AssessmentModule {}
