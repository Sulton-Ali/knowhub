import { Injectable } from '@nestjs/common';

import { ErrorCode, type PutAnswerRequest } from '@knowhub/contracts';

import { throwAttemptsDomainError } from './attempts-domain.error';
import { AttemptsAnswersRepository } from './attempts-answers.repository';
import { AttemptsRepository } from './attempts.repository';

/**
 * `PUT /attempts/{attemptId}/answers/{attemptQuestionId}` (docs/05-API.md § Assessment —
 * taking a test; docs/03-ARCHITECTURE.md ADR-007; AGENTS.md hard rules 3-4). `204` on
 * success; answers may be overwritten freely until submit, which
 * `AttemptsAnswersRepository.upsertAnswer` implements as a real upsert against
 * `attempt_answers`' `UNIQUE (attempt_question_id)`, not an append.
 *
 * Every check below runs in order, and each returns as soon as it fails — a later check
 * never runs against state an earlier one already rejected:
 *
 * 1. **Ownership.** `attempt.userId !== userId` (including "no such attempt at all") maps
 *    to the SAME `NOT_FOUND`, never a different code — a caller must not be able to tell
 *    "this attempt does not exist" from "this attempt exists but is not yours" (task
 *    brief: "a mismatch must not reveal whether the attempt exists").
 * 2. **Status.** Only `'in_progress'` accepts writes. `'submitted'` maps to the documented
 *    `ATTEMPT_ALREADY_SUBMITTED`. `'expired'`/`'abandoned'` have no documented code of
 *    their own — `ATTEMPT_DEADLINE_PASSED` is the closest fit and the only one of the two
 *    states reachable from real code today (the sweep job that produces either is a later
 *    task; nothing in this module writes them yet).
 * 3. **Deadline, from the SERVER clock only** (hard rule 4) — re-checked on every write,
 *    deliberately independent of `status`. The sweep job that flips `status` to `'expired'`
 *    once `deadline_at` passes does not exist yet (a later task), so a row can sit at
 *    `status = 'in_progress'` in the database for an arbitrary time after its deadline has
 *    genuinely passed; relying on `status` alone would accept a write during that gap. `now`
 *    is captured once, from `new Date()`, and never from any client-supplied value — not a
 *    header, not a body field (`putAnswerRequestSchema` carries none).
 * 4. **`attemptQuestionId` really belongs to `attemptId`.**
 *    `AttemptsRepository.attemptQuestionBelongsToAttempt` — see its own header for why
 *    `findAttemptQuestionOptionIds` alone cannot make this distinction for a short-answer
 *    question. Failing this also maps to `NOT_FOUND`: the URL names a nested resource
 *    (`attemptQuestionId` under `attemptId`) that does not exist for this attempt.
 * 5. **`selectedOptionIds` are all frozen, valid options for THIS `attemptQuestionId`,
 *    scoped to THIS `attemptId`.** Only checked when `selectedOptionIds` is non-empty — an
 *    empty array is always valid (an unanswered or deselected choice question, or any
 *    short-answer question, which freezes zero options). A short-answer `attemptQuestionId`
 *    given a non-empty `selectedOptionIds` fails here too, because its valid-option set is
 *    empty by construction.
 */
@Injectable()
export class AttemptsAnswersService {
  constructor(
    private readonly repository: AttemptsRepository,
    private readonly answersRepository: AttemptsAnswersRepository,
  ) {}

  async putAnswer(
    userId: string,
    attemptId: string,
    attemptQuestionId: string,
    body: PutAnswerRequest,
  ): Promise<void> {
    // One snapshot of "now" for the deadline re-check and the recorded `answeredAt` — never
    // re-read the clock mid-request, and never take it from the client (hard rule 4).
    const now = new Date();

    const attempt = await this.repository.findAttemptById(attemptId);
    if (!attempt || attempt.userId !== userId) {
      throwAttemptsDomainError(ErrorCode.NOT_FOUND);
    }

    if (attempt.status === 'submitted') {
      throwAttemptsDomainError(ErrorCode.ATTEMPT_ALREADY_SUBMITTED);
    }
    if (attempt.status !== 'in_progress') {
      throwAttemptsDomainError(ErrorCode.ATTEMPT_DEADLINE_PASSED);
    }

    if (attempt.deadlineAt !== null && now > attempt.deadlineAt) {
      throwAttemptsDomainError(ErrorCode.ATTEMPT_DEADLINE_PASSED);
    }

    const belongs = await this.repository.attemptQuestionBelongsToAttempt(
      attemptId,
      attemptQuestionId,
    );
    if (!belongs) {
      throwAttemptsDomainError(ErrorCode.NOT_FOUND);
    }

    if (body.selectedOptionIds.length > 0) {
      const validOptionIds = new Set(
        await this.repository.findAttemptQuestionOptionIds(attemptId, attemptQuestionId),
      );
      const hasInvalidOption = body.selectedOptionIds.some((id) => !validOptionIds.has(id));
      if (hasInvalidOption) {
        throwAttemptsDomainError(ErrorCode.VALIDATION_FAILED, {
          fields: [{ path: 'selectedOptionIds', code: 'INVALID_OPTION' }],
        });
      }
    }

    await this.answersRepository.upsertAnswer({
      attemptId,
      attemptQuestionId,
      selectedOptionIds: body.selectedOptionIds,
      textAnswer: body.textAnswer,
      answeredAt: now,
    });
  }
}
