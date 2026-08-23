import { Inject, Injectable } from '@nestjs/common';

import {
  ErrorCode,
  TEXT_ANSWER_MAX_LENGTH,
  type PutAnswerRequest,
  type QuestionType,
} from '@knowhub/contracts';

import type { DbClient } from '../db/client';
import { DRIZZLE } from '../db/db.constants';
import { throwAttemptsDomainError } from './attempts-domain.error';
import { AttemptsAnswersRepository } from './attempts-answers.repository';
import type { ValidationField } from './attempts-validation';
import { AttemptsRepository } from './attempts.repository';

/**
 * `PUT /attempts/{attemptId}/answers/{attemptQuestionId}` (docs/05-API.md § Assessment —
 * taking a test; docs/03-ARCHITECTURE.md ADR-007; AGENTS.md hard rules 3-4). `204` on
 * success; answers may be overwritten freely until submit, which
 * `AttemptsAnswersRepository.upsertAnswer` implements as a real upsert against
 * `attempt_answers_attempt_question_id_unique`, not an append.
 *
 * **All of it runs in ONE transaction holding the attempt's row lock** (`FOR UPDATE`, via
 * `AttemptsAnswersRepository.lockAttemptForAnswerWrite`) — the same row and the same lock
 * `AttemptsGradingService.gradeAttempt` takes. Without it the two interleave and a grade
 * can be computed from an answer that an in-flight write then replaces, leaving a
 * `score_percent` that no longer derives from the stored answers (T6-E2 review round 3,
 * reviewer 2). The lock is also why the clock is read AFTER it resolves, not before, and
 * why the two `AttemptsRepository` reads below now take an executor.
 *
 * Every check below runs in order, and each returns as soon as it fails — a later check
 * never runs against state an earlier one already rejected:
 *
 * 1. **Ownership.** `attempt.userId !== userId` (including "no such attempt at all") maps
 *    to the SAME `NOT_FOUND`, never a different code — a caller must not be able to tell
 *    "this attempt does not exist" from "this attempt exists but is not yours" (task
 *    brief: "a mismatch must not reveal whether the attempt exists").
 * 2. **Status.** Only `'in_progress'` accepts writes, and WHICH rejection a student gets
 *    depends on what the status means to them (owner ruling, 2026-08-09, widened
 *    2026-08-09 to cover `'abandoned'`):
 *    - `'expired'` or `'abandoned'` → `ATTEMPT_DEADLINE_PASSED` (410). Both are the sweep's
 *      timed-out outcomes for the same student (`'abandoned'` is the escape hatch when the
 *      sweep could not grade the attempt, 04-DATA-MODEL.md) — that must read the same
 *      whether or not `attempts.sweep` has ticked yet — see step 3. A client that renders
 *      "time is up" on 410 alone must not need to know the job exists.
 *    - `'submitted'` → `ATTEMPT_NOT_IN_PROGRESS` (409). Deliberately NOT
 *      `ATTEMPT_ALREADY_SUBMITTED`: that code's catalogue meaning is "idempotent replay
 *      returns the original result", which describes `POST /attempts/{id}/submit`'s own
 *      behaviour, not a PUT that only ever produces an error envelope with nothing to replay.
 * 3. **Deadline, from the SERVER clock only** (hard rule 4) — re-checked on every write,
 *    deliberately independent of `status`. The sweep job that flips `status` to `'expired'`
 *    once `deadline_at` passes does not exist yet (a later task), so a row can sit at
 *    `status = 'in_progress'` in the database for an arbitrary time after its deadline has
 *    genuinely passed; relying on `status` alone would accept a write during that gap. Both
 *    routes answer `ATTEMPT_DEADLINE_PASSED`, which is the point: the sweep changes when the
 *    status flips, never what the student is told. `now` is captured once, from `new Date()`,
 *    and never from any client-supplied value — not a header, not a body field
 *    (`putAnswerRequestSchema` carries none).
 * 4. **`attemptQuestionId` really belongs to `attemptId`, and its question TYPE.**
 *    `AttemptsRepository.findAttemptQuestionType` — see its own header for why
 *    `findAttemptQuestionOptionIds` alone cannot make the ownership distinction for a
 *    short-answer question, and why this needed the type anyway. `undefined` maps to
 *    `NOT_FOUND`: the URL names a nested resource (`attemptQuestionId` under `attemptId`)
 *    that does not exist for this attempt.
 * 5. **Shape must match the question type** (owner ruling, 2026-08-09 — "bad data must
 *    never reach the database"). Checked BEFORE option-id membership, and all at once —
 *    `VALIDATION_FAILED` lists every offending field, not just the first:
 *    - `selectedOptionIds` may not contain a duplicate id, regardless of type.
 *    - `textAnswer` may not exceed `TEXT_ANSWER_MAX_LENGTH` characters, regardless of type
 *      (owner ruling, 2026-08-11 — moved here from `putAnswerRequestSchema` so it
 *      aggregates with the other rules below instead of short-circuiting them at the
 *      controller's `safeParse`).
 *    - `single_choice` / `true_false`: at most one id in `selectedOptionIds`.
 *    - `textAnswer` must be `null` for every type except `short_answer`.
 *    - `short_answer` must have an empty `selectedOptionIds` — it freezes no options, so
 *      this is enforced BY RULE here, not merely by the coincidence that its frozen option
 *      set is empty (which `findAttemptQuestionOptionIds` alone would otherwise rely on).
 * 6. **`selectedOptionIds` are all frozen, valid options for THIS `attemptQuestionId`,
 *    scoped to THIS `attemptId`.** Only reached once shape validation (step 5) has already
 *    passed, so this only ever runs against a non-empty `selectedOptionIds` on a choice or
 *    `true_false` question.
 */
@Injectable()
export class AttemptsAnswersService {
  constructor(
    @Inject(DRIZZLE) private readonly dbClient: DbClient,
    private readonly repository: AttemptsRepository,
    private readonly answersRepository: AttemptsAnswersRepository,
  ) {}

  async putAnswer(
    userId: string,
    attemptId: string,
    attemptQuestionId: string,
    body: PutAnswerRequest,
  ): Promise<void> {
    // ONE transaction holding the attempt's row lock from the first check to the write.
    // Every check below reads state the grading transaction can change, and `upsertAnswer`
    // changes state grading READS — so without the lock they interleave: a grader can read
    // the answers, mark them, and finalise while this write is between its deadline check
    // and its upsert, leaving a graded attempt whose stored answer is not the one that was
    // marked (`onConflictDoUpdate` replaces the student's submitted fields and leaves the
    // two grading-result columns exactly as grading wrote them, so `score_percent` no
    // longer derives from the row it is supposed to summarise). `AttemptsGradingService`
    // locks the same row with the same `FOR UPDATE`, so whichever arrives second waits and
    // then re-reads what the first committed. Review round 3, reviewer 2, T6-E2.
    return this.dbClient.db.transaction(async (tx) => {
      const attempt = await this.answersRepository.lockAttemptForAnswerWrite(tx, attemptId);
      if (!attempt || attempt.userId !== userId) {
        throwAttemptsDomainError(ErrorCode.NOT_FOUND);
      }

      // One snapshot of "now" for the deadline re-check and the recorded `answeredAt` —
      // never re-read the clock mid-request, and never take it from the client (hard rule
      // 4). Captured AFTER the lock resolves, not before: this call can sit blocked on
      // `FOR UPDATE` behind a grader for an arbitrary time, and a `now` read before the
      // wait would let a write that is late by the time it actually lands be judged
      // against the moment it merely arrived.
      const now = new Date();

      // `'expired'` and `'abandoned'` are both deadline events, so they answer with the
      // deadline code — checked BEFORE the general status guard below, which would otherwise
      // swallow them (owner ruling, widened 2026-08-09 to include `'abandoned'`).
      if (attempt.status === 'expired' || attempt.status === 'abandoned') {
        throwAttemptsDomainError(ErrorCode.ATTEMPT_DEADLINE_PASSED);
      }

      if (attempt.status !== 'in_progress') {
        throwAttemptsDomainError(ErrorCode.ATTEMPT_NOT_IN_PROGRESS);
      }

      if (attempt.deadlineAt !== null && now > attempt.deadlineAt) {
        throwAttemptsDomainError(ErrorCode.ATTEMPT_DEADLINE_PASSED);
      }

      const questionType = await this.repository.findAttemptQuestionType(
        tx,
        attemptId,
        attemptQuestionId,
      );
      if (!questionType) {
        throwAttemptsDomainError(ErrorCode.NOT_FOUND);
      }

      const shapeFields = validateAnswerShape(questionType, body);
      if (shapeFields.length > 0) {
        throwAttemptsDomainError(ErrorCode.VALIDATION_FAILED, { fields: shapeFields });
      }

      if (body.selectedOptionIds.length > 0) {
        const validOptionIds = new Set(
          await this.repository.findAttemptQuestionOptionIds(tx, attemptId, attemptQuestionId),
        );
        const hasInvalidOption = body.selectedOptionIds.some((id) => !validOptionIds.has(id));
        if (hasInvalidOption) {
          throwAttemptsDomainError(ErrorCode.VALIDATION_FAILED, {
            fields: [{ path: 'selectedOptionIds', code: 'INVALID_OPTION' }],
          });
        }
      }

      await this.answersRepository.upsertAnswer(tx, {
        attemptId,
        attemptQuestionId,
        selectedOptionIds: body.selectedOptionIds,
        textAnswer: body.textAnswer,
        answeredAt: now,
      });
    });
  }
}

/**
 * Pure shape check against the question's frozen type (owner ruling, 2026-08-09) — no DB
 * access, so every rule is a unit-testable branch (`attempts-answers-shape.test.ts`).
 * Returns every violated rule, not just the first, matching `docs/05-API.md`'s "list every
 * offending field at once" convention. Exported for that direct unit test only — the HTTP
 * path always goes through `AttemptsAnswersService.putAnswer` above.
 */
export function validateAnswerShape(
  questionType: QuestionType,
  body: PutAnswerRequest,
): ValidationField[] {
  const fields: ValidationField[] = [];
  const { selectedOptionIds, textAnswer } = body;

  if (new Set(selectedOptionIds).size !== selectedOptionIds.length) {
    fields.push({ path: 'selectedOptionIds', code: 'DUPLICATE_OPTION' });
  }

  if (textAnswer !== null && textAnswer.length > TEXT_ANSWER_MAX_LENGTH) {
    fields.push({ path: 'textAnswer', code: 'TOO_BIG' });
  }

  if (questionType === 'short_answer') {
    if (selectedOptionIds.length > 0) {
      fields.push({ path: 'selectedOptionIds', code: 'INVALID_FOR_TYPE' });
    }
    return fields;
  }

  if (textAnswer !== null) {
    fields.push({ path: 'textAnswer', code: 'INVALID_FOR_TYPE' });
  }
  if (
    (questionType === 'single_choice' || questionType === 'true_false') &&
    selectedOptionIds.length > 1
  ) {
    fields.push({ path: 'selectedOptionIds', code: 'TOO_MANY_OPTIONS' });
  }

  return fields;
}
