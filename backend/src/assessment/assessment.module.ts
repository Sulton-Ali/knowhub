import { Module } from '@nestjs/common';

import { DbModule } from '../db/db.module';
import { AssessmentRepository } from './assessment.repository';
import { AssessmentService } from './assessment.service';
import { QuestionBanksController } from './question-banks.controller';
import { QuestionsController } from './questions.controller';

@Module({
  imports: [DbModule],
  controllers: [QuestionBanksController, QuestionsController],
  providers: [AssessmentRepository, AssessmentService],
  exports: [AssessmentService, AssessmentRepository],
})
export class AssessmentModule {}
