import { Controller, Headers, HttpCode, Param, ParseUUIDPipe, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { z } from 'zod';

import { ErrorCode } from '@knowhub/contracts';

import { Auth } from '../auth/decorators/auth.decorator';
import { ThrottleAttemptSubmit } from '../rate-limit/rate-limit.decorators';
import { throwAttemptsDomainError } from './attempts-domain.error';
import { AttemptsSubmitService } from './attempts-submit.service';

/** Same convention as `media.service.ts`'s own `idempotencyKeySchema` — `z.uuid()` is Zod 4
 * top-level. Kept local rather than shared, matching the house per-module pattern
 * (`attempts-validation.ts`'s own header says the same about `ValidationField`). */
const idempotencyKeySchema = z.uuid();

/**
 * `POST /attempts/{attemptId}/submit` (docs/05-API.md § Assessment — taking a test;
 * `docs/05-API.md:71` for the required header, `:183` for the rate limit).
 *
 * T7-B — the HTTP half only. `AttemptsSubmitService.submit` (T7-A) already resolves every
 * row of the submit-precedence table under its own grading lock; this controller does not
 * re-decide any of it. It maps the two outcomes the service can return:
 * - `{ outcome: 'graded' }` -> `200`, the body exactly as the service produced it.
 * - `{ outcome: 'deadline_passed' }` -> `410 ATTEMPT_DEADLINE_PASSED`, no score in the body
 *   (thrown here so the global exception filter builds the envelope the same way every
 *   other domain error does).
 *
 * No `@VerifiedEmail()` — same reasoning as `AttemptsAnswersController`'s own header: the
 * gate sits only at `POST /tests/{testId}/attempts`, and an `attemptId` can only exist for a
 * user who already cleared it there.
 *
 * **No `Idempotency-Key` store here** (owner ruling, 2026-08-23 — `attempts-submit.service.ts`'s
 * own header has the full argument). `media.service.ts` DOES keep a Redis key store for
 * `POST /media/upload-intent`; that is not an inconsistency to "fix" by adding one here. The
 * two endpoints differ in exactly the fact that makes a store necessary or not: an
 * upload-intent replay has no prior ledger row to read back — a fresh `mediaId` and a fresh
 * presigned URL would be minted every time without a store remembering the first one — while
 * a submit replay always lands on an attempt row that already carries the result (row 2 or
 * row 5 twice, `attempts-submit.service.ts:34-45`), so the header only ever needs to be
 * well-formed, never remembered.
 */
@Controller('attempts')
export class AttemptsSubmitController {
  constructor(private readonly attemptsSubmit: AttemptsSubmitService) {}

  @Auth()
  @ThrottleAttemptSubmit()
  @Post(':attemptId/submit')
  @HttpCode(200)
  async submit(
    @Req() req: Request,
    @Param('attemptId', ParseUUIDPipe) attemptId: string,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
  ) {
    const parsedKey = idempotencyKeySchema.safeParse(idempotencyKey);
    if (!parsedKey.success) {
      throwAttemptsDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: [{ path: 'Idempotency-Key', code: 'INVALID_FORMAT' }],
      });
    }

    const result = await this.attemptsSubmit.submit(req.knowHubUserId!, attemptId);
    if (result.outcome === 'deadline_passed') {
      throwAttemptsDomainError(ErrorCode.ATTEMPT_DEADLINE_PASSED);
    }
    return result.body;
  }
}
