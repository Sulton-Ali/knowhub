import {
  Body,
  Controller,
  Delete,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Req,
} from '@nestjs/common';
import type { Request } from 'express';

import { ErrorCode } from '@knowhub/contracts';

import { Auth } from '../auth/decorators/auth.decorator';
import { throwAssessmentDomainError } from './assessment-domain.error';
import { zodErrorToValidationFields } from './assessment-validation';
import {
  patchQuestionRequestSchema,
  questionAuthoringResponseSchema,
  type PatchQuestionRequest,
} from './assessment.dto';
import { AssessmentService } from './assessment.service';

@Controller('questions')
export class QuestionsController {
  constructor(private readonly assessment: AssessmentService) {}

  @Auth('teacher')
  @Patch(':id')
  async patch(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) questionId: string,
    @Body() body: PatchQuestionRequest,
  ) {
    const parsed = patchQuestionRequestSchema.safeParse(body);
    if (!parsed.success) {
      throwAssessmentDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: zodErrorToValidationFields(parsed.error),
      });
    }
    const question = await this.assessment.patchQuestion(
      req.knowHubUserId!,
      questionId,
      parsed.data,
    );
    return questionAuthoringResponseSchema.parse(question);
  }

  @Auth('teacher')
  @Delete(':id')
  @HttpCode(204)
  async remove(@Req() req: Request, @Param('id', ParseUUIDPipe) questionId: string) {
    await this.assessment.deleteQuestion(req.knowHubUserId!, questionId);
  }
}
