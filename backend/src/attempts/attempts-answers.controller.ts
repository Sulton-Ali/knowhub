import { Body, Controller, HttpCode, Param, ParseUUIDPipe, Put, Req } from '@nestjs/common';
import type { Request } from 'express';

import { ErrorCode, putAnswerRequestSchema, type PutAnswerRequest } from '@knowhub/contracts';

import { Auth } from '../auth/decorators/auth.decorator';
import { throwAttemptsDomainError } from './attempts-domain.error';
import { zodErrorToValidationFields } from './attempts-validation';
import { AttemptsAnswersService } from './attempts-answers.service';

/**
 * `PUT /attempts/{attemptId}/answers/{attemptQuestionId}` (docs/05-API.md § Assessment —
 * taking a test). Shares the `attempts` route prefix with `AttemptsResumeController` — the
 * same multiple-controllers-per-prefix pattern `AttemptsStartController`'s header already
 * documents for `tests`; no route collides.
 *
 * No `@VerifiedEmail()` here: only `POST /tests/{testId}/attempts` carries that gate
 * (docs/05-API.md § Authentication — "the gate sits exactly where the product value is").
 * An `attemptId` can only exist for a user who already cleared it at start, so re-checking
 * here would be redundant, not an extra safeguard.
 */
@Controller('attempts')
export class AttemptsAnswersController {
  constructor(private readonly attemptsAnswers: AttemptsAnswersService) {}

  @Auth()
  @Put(':attemptId/answers/:attemptQuestionId')
  @HttpCode(204)
  async putAnswer(
    @Req() req: Request,
    @Param('attemptId', ParseUUIDPipe) attemptId: string,
    @Param('attemptQuestionId', ParseUUIDPipe) attemptQuestionId: string,
    @Body() body: PutAnswerRequest,
  ): Promise<void> {
    const parsed = putAnswerRequestSchema.safeParse(body);
    if (!parsed.success) {
      throwAttemptsDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: zodErrorToValidationFields(parsed.error),
      });
    }
    await this.attemptsAnswers.putAnswer(
      req.knowHubUserId!,
      attemptId,
      attemptQuestionId,
      parsed.data,
    );
  }
}
