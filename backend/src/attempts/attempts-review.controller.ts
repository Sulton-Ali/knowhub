import { Controller, Get, Param, ParseUUIDPipe, Req } from '@nestjs/common';
import type { Request } from 'express';

import { ErrorCode, attemptReviewResponseSchema } from '@knowhub/contracts';

import { Auth } from '../auth/decorators/auth.decorator';
import { throwAttemptsDomainError } from './attempts-domain.error';
import { AttemptsReviewService } from './attempts-review.service';

/**
 * `GET /attempts/{attemptId}/review` (docs/05-API.md § Assessment — taking a test) — the
 * per-question review of a GRADED attempt. Shares the `attempts` route prefix with the
 * other attempt controllers.
 *
 * The HTTP half only. `AttemptsReviewService.review` resolves every row of the review
 * precedence table; this controller re-decides none of it and maps the three outcomes:
 * - `{ outcome: 'not_found' }`  -> `404 NOT_FOUND` (a non-owner and a missing attempt are
 *   indistinguishable from outside — never a `403`, which would confirm the id exists)
 * - `{ outcome: 'not_graded' }` -> `409 ATTEMPT_NOT_GRADED` (`in_progress` or `abandoned`)
 * - `{ outcome: 'review' }`     -> `200`
 *
 * No named throttle: docs/05-API.md § Rate limits gives this route the "everything else"
 * default (120/min authenticated), unlike the submit route's 10/min.
 *
 * No `@VerifiedEmail()` — same reasoning as every other attempt controller: the gate sits
 * only at `POST /tests/{testId}/attempts`, and an `attemptId` cannot exist for a user who
 * never cleared it there.
 */
@Controller('attempts')
export class AttemptsReviewController {
  constructor(private readonly attemptsReview: AttemptsReviewService) {}

  @Auth()
  @Get(':attemptId/review')
  async review(@Req() req: Request, @Param('attemptId', ParseUUIDPipe) attemptId: string) {
    const result = await this.attemptsReview.review(req.knowHubUserId!, attemptId);

    if (result.outcome === 'not_found') {
      throwAttemptsDomainError(ErrorCode.NOT_FOUND);
    }
    if (result.outcome === 'not_graded') {
      throwAttemptsDomainError(ErrorCode.ATTEMPT_NOT_GRADED);
    }

    // Cheap backstop parse, matching every other controller's house style. It is also the
    // last line of defence for the "nothing from submit's body" rule: the schema is a plain
    // `z.object`, so it strips an unknown key rather than rejecting it — a `pointsEarned`
    // that ever appeared upstream would not reach the client through here.
    return attemptReviewResponseSchema.parse(result.body);
  }
}
