import { Controller, Get, Param, ParseUUIDPipe, Req } from '@nestjs/common';
import type { Request } from 'express';

import { attemptResumeResponseSchema } from '@knowhub/contracts';

import { Auth } from '../auth/decorators/auth.decorator';
import { AttemptsResumeService } from './attempts-resume.service';

/**
 * `GET /attempts/{attemptId}` (docs/05-API.md § Assessment — taking a test) — resume after
 * refresh or device switch. Shares the `attempts` route prefix with
 * `AttemptsAnswersController` — see that controller's header for the shared-prefix pattern.
 *
 * No `@VerifiedEmail()` — same reasoning as `AttemptsAnswersController`: only attempt start
 * carries that gate, and an `attemptId` cannot exist for a user who never cleared it.
 */
@Controller('attempts')
export class AttemptsResumeController {
  constructor(private readonly attemptsResume: AttemptsResumeService) {}

  @Auth()
  @Get(':attemptId')
  async resume(@Req() req: Request, @Param('attemptId', ParseUUIDPipe) attemptId: string) {
    const result = await this.attemptsResume.resumeAttempt(req.knowHubUserId!, attemptId);
    // Cheap backstop parse, matching every other controller's house style — the load-bearing
    // parse already happened inside the service.
    return attemptResumeResponseSchema.parse(result);
  }
}
