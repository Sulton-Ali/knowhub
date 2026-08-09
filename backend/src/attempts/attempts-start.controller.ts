import { Controller, HttpCode, Param, ParseUUIDPipe, Post, Req } from '@nestjs/common';
import type { Request } from 'express';

import { attemptStartResponseSchema } from '@knowhub/contracts';

import { Auth } from '../auth/decorators/auth.decorator';
import { VerifiedEmail } from '../auth/decorators/verified-email.decorator';
import { AttemptsStartService } from './attempts-start.service';

/**
 * `POST /tests/{testId}/attempts` (docs/05-API.md § Assessment — taking a test). Shares
 * the `tests` route prefix with `AssessmentModule`'s `TestsController` — the same
 * multiple-controllers-per-prefix pattern already used for `content`
 * (`content.controller.ts` / `content-public.controller.ts`); no route collides.
 *
 * `EMAIL_NOT_VERIFIED` sits here (`@VerifiedEmail()`), not on the whole `tests` resource
 * — reading a test is public/registered, only taking one requires a verified email
 * (docs/05-API.md § Authentication: "the gate sits exactly where the product value is").
 */
@Controller('tests')
export class AttemptsStartController {
  constructor(private readonly attemptsStart: AttemptsStartService) {}

  @Auth()
  @VerifiedEmail()
  @Post(':testId/attempts')
  @HttpCode(201)
  async start(@Req() req: Request, @Param('testId', ParseUUIDPipe) testId: string) {
    const result = await this.attemptsStart.startAttempt(req.knowHubUserId!, testId, req.locale);
    // Load-bearing parse is INSIDE the transaction, in attempts-start.service.ts — a shape
    // failure there rolls the freeze back before anything commits (2026-08-08 re-review,
    // item F). `result` here is already a parsed `AttemptStartResponse`; this second parse
    // is a cheap backstop matching every other controller's house style, not the guarantee.
    return attemptStartResponseSchema.parse(result);
  }
}
