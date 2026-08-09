import { Inject, Injectable } from '@nestjs/common';

import {
  ErrorCode,
  attemptStartResponseSchema,
  type AttemptStartResponse,
  type LocaleCode,
} from '@knowhub/contracts';

import { AssessmentAttemptSafeRepository } from '../assessment/assessment-attempt-safe.repository';
import { AssessmentSnapshotSourceRepository } from '../assessment/assessment-snapshot-source.repository';
import type { DbClient } from '../db/client';
import { DRIZZLE } from '../db/db.constants';
import { assertAttemptEligible } from './attempt-eligibility';
import { resolveAssessmentTranslation } from './attempt-locale';
import { orderOptions, selectAndOrderPoolQuestions } from './attempt-sampling';
import { buildFrozenSnapshotRows, type FreezeQuestionInput } from './attempt-snapshot-freeze';
import { throwAttemptsDomainError } from './attempts-domain.error';
import { AttemptsSnapshotWriteRepository } from './attempts-snapshot-write.repository';
import {
  ONE_ACTIVE_ATTEMPT_CONSTRAINT,
  AttemptsStartRepository,
} from './attempts-start.repository';

/** Bounds the attempt_no-race retry loop below — see its call site for why a retry (not
 * an immediate error) is the correct response to that specific collision. */
const MAX_ATTEMPT_NUMBER_RETRIES = 5;

/** Internal control-flow signal only — never crosses this method's boundary, never
 * carries an `ErrorCode`, never serialised. Distinguishes "the attempt_no this attempt
 * computed collided under a race, retry with a fresh one" from every other failure. */
class AttemptNumberRaceError extends Error {}

/**
 * `POST /tests/{testId}/attempts` (docs/05-API.md § Assessment — taking a test;
 * docs/03-ARCHITECTURE.md ADR-007; docs/04-DATA-MODEL.md §§ 6-7). This service owns the
 * ONE transaction that freezes the paper: it reads eligibility/pool/live-question data
 * (plain, non-transactional reads — nothing there needs atomicity with the writes), then
 * opens `this.dbClient.db.transaction(...)` and passes its `tx` to every repository that
 * writes inside it — `AttemptsStartRepository` (test_attempts, attempt_questions) AND
 * `AttemptsSnapshotWriteRepository` (the frozen secret columns). Neither repository owns
 * the transaction itself; see both files' headers for why.
 *
 * This file is deliberately NOT on the `scripts/guards.sh` secret-column allow-list, and
 * must never be added back to it (reviewer finding, 2026-08-08): it is the file that
 * builds the 201 response body, so it is exactly the read path the guard's own header says
 * must never be exempted. The correctness-flag / short-answer-key merge that DOES need the
 * real secret values lives in `attempt-snapshot-freeze.ts` instead (allow-listed there,
 * narrowly) — this file passes the raw secret source rows straight through to it and never
 * itself names one of the secret answer-key fields as an identifier.
 *
 * The 201 response is built AND strict-parsed against `attemptStartResponseSchema` INSIDE
 * the transaction, not after it commits (reviewer finding, 2026-08-08): a shape bug caught
 * only after commit would leave an `in_progress` row on disk with no way for the student to
 * reach it — there is no resume or abandon path yet, so `one_active_attempt_per_test` would
 * lock them out of the test permanently. Parsing before the transaction resolves means a
 * shape failure rolls the whole freeze back instead.
 *
 * `attemptNo` is computed and the insert attempted INSIDE the transaction, and retried in
 * a fresh transaction (up to `MAX_ATTEMPT_NUMBER_RETRIES` times) on a specific 23505: the
 * table-wide `UNIQUE (test_id, user_id, attempt_no)`, not the partial
 * `one_active_attempt_per_test` index. `backend/src/db/schema/attempts.schema.integration.test.ts`
 * (already merged) proves both constraints exist and that a genuine concurrent race on the
 * same computed `attempt_no` hits the table-wide one, not the partial index — and its own
 * comment instructs T4 not to map that collision onto `ATTEMPT_ALREADY_ACTIVE`, because it
 * is transient: a fresh count on retry produces a fresh `attempt_no`, or discovers the
 * racing request's attempt really is still active (in which case the retry itself then
 * hits the partial index and correctly reports `ATTEMPT_ALREADY_ACTIVE`). Only a 23505 on
 * `one_active_attempt_per_test` is reported as `ATTEMPT_ALREADY_ACTIVE` directly — never
 * silently resolved to the pre-existing attempt (owner decision, 2026-08-08), which would
 * hide a real client bug behind a success.
 *
 * `now` is captured ONCE, before the retry loop, and reused by every retry — deliberately
 * NOT recomputed per attempt (reviewer finding, 2026-08-08). A retry only ever happens
 * milliseconds after the first try, and reusing the original `now` errs toward a SHORTER
 * `deadline_at` than a fresh clock read would give (the deadline is `now + time_limit`,
 * computed from an earlier `now`), never a longer one — the safe direction for a
 * server-authoritative timer. Do not "fix" this by moving `now` inside the loop.
 */
@Injectable()
export class AttemptsStartService {
  constructor(
    @Inject(DRIZZLE) private readonly dbClient: DbClient,
    private readonly assessmentAttemptSafe: AssessmentAttemptSafeRepository,
    private readonly snapshotSource: AssessmentSnapshotSourceRepository,
    private readonly startRepository: AttemptsStartRepository,
    private readonly snapshotWrite: AttemptsSnapshotWriteRepository,
  ) {}

  async startAttempt(
    userId: string,
    testId: string,
    locale: LocaleCode,
  ): Promise<AttemptStartResponse> {
    // One snapshot of "now" for eligibility, deadline_at and serverTime — never re-read
    // the clock mid-request (AGENTS.md hard rule 4). Reused across retries — see the
    // class header.
    const now = new Date();

    const testConfig = await this.assessmentAttemptSafe.findTestConfigForAttemptStart(testId);
    if (!testConfig) {
      throwAttemptsDomainError(ErrorCode.NOT_FOUND);
    }

    const [precheckPriorAttemptsCount, poolEntries] = await Promise.all([
      this.startRepository.countAttemptsForUserAndTest(testId, userId),
      this.assessmentAttemptSafe.listPoolEntries(testId),
    ]);

    // Fail-fast pre-check on a cheap, good-enough read, BEFORE the expensive live-question
    // fetch and secret-column freeze below. The authoritative max_attempts decision is
    // re-made inside the transaction (see the retry loop) against a fresh count.
    // `listPoolEntries` already excludes `questions.is_active = false` (owner ruling,
    // 2026-08-08 — docs/04-DATA-MODEL.md § 6), so `poolEntries.length` here is the ACTIVE
    // pool size, and `POOL_TOO_SMALL` correctly fails a pool that only LOOKS big enough.
    assertAttemptEligible({
      testStatus: testConfig.status,
      availableFrom: testConfig.availableFrom,
      availableTo: testConfig.availableTo,
      maxAttempts: testConfig.maxAttempts,
      priorAttemptsCount: precheckPriorAttemptsCount,
      poolSize: poolEntries.length,
      questionCount: testConfig.questionCount,
      now,
    });

    const sampledQuestionIds = selectAndOrderPoolQuestions(
      poolEntries,
      testConfig.questionCount,
      testConfig.shuffleQuestions,
    );
    const pointsOverrideByQuestion = new Map(
      poolEntries.map((entry) => [entry.questionId, entry.pointsOverride]),
    );

    const liveQuestions =
      await this.assessmentAttemptSafe.findQuestionsForAttemptByIds(sampledQuestionIds);
    const liveQuestionsById = new Map(liveQuestions.map((q) => [q.id, q]));
    const orderedQuestions = sampledQuestionIds.map((id) => {
      const question = liveQuestionsById.get(id);
      if (!question) {
        // The pool referenced a question id that no longer resolves in `questions` — a
        // data-integrity gap (test_questions.question_id is ON DELETE RESTRICT, so this
        // should be unreachable), not a client-triggered condition. Fail loudly.
        throw new Error(`attempt start: sampled question ${id} not found in the live bank`);
      }
      return question;
    });

    const allOptionIds = orderedQuestions.flatMap((q) => q.options.map((option) => option.id));
    const shortAnswerQuestionIds = orderedQuestions
      .filter((q) => q.type === 'short_answer')
      .map((q) => q.id);

    // Raw secret source rows — passed straight through to attempt-snapshot-freeze.ts
    // below, never destructured here. See the class header for why.
    const [correctnessSourceRows, shortAnswerKeySourceRows] = await Promise.all([
      this.snapshotSource.findOptionCorrectness(allOptionIds),
      this.snapshotSource.findShortAnswerKeys(shortAnswerQuestionIds),
    ]);

    type FrozenOption = { optionId: string; sortOrder: number; text: string };
    type FrozenQuestion = {
      questionId: string;
      type: (typeof orderedQuestions)[number]['type'];
      pointsPossible: number;
      prompt: string;
      translationFallback: boolean;
      options: FrozenOption[];
    };

    const frozenQuestions: FrozenQuestion[] = orderedQuestions.map((question) => {
      const promptResolved = resolveAssessmentTranslation(
        question.translations,
        locale,
        testConfig.originalLocale,
      );
      if (!promptResolved) {
        throw new Error(`attempt start: question ${question.id} has no prompt translation`);
      }

      const orderedOptions = orderOptions(question.options, testConfig.shuffleOptions);
      const options: FrozenOption[] = orderedOptions.map((option, index) => {
        const textResolved = resolveAssessmentTranslation(
          option.translations,
          locale,
          testConfig.originalLocale,
        );
        if (!textResolved) {
          throw new Error(`attempt start: option ${option.id} has no text translation`);
        }
        return { optionId: option.id, sortOrder: index, text: textResolved.translation.text };
      });

      return {
        questionId: question.id,
        type: question.type,
        pointsPossible: pointsOverrideByQuestion.get(question.id) ?? question.points,
        prompt: promptResolved.translation.prompt,
        translationFallback: promptResolved.translationFallback,
        options,
      };
    });

    const pointsPossible = frozenQuestions.reduce((sum, q) => sum + q.pointsPossible, 0);
    const deadlineAt =
      testConfig.timeLimitSeconds !== null
        ? new Date(now.getTime() + testConfig.timeLimitSeconds * 1000)
        : null;

    let outcome: AttemptStartResponse | undefined;

    for (let retry = 0; retry < MAX_ATTEMPT_NUMBER_RETRIES; retry++) {
      try {
        outcome = await this.dbClient.db.transaction(async (tx) => {
          const attemptNo =
            (await this.startRepository.countAttemptsForUserAndTest(testId, userId, tx)) + 1;
          if (testConfig.maxAttempts !== null && attemptNo > testConfig.maxAttempts) {
            throwAttemptsDomainError(ErrorCode.MAX_ATTEMPTS_REACHED);
          }

          let attempt;
          try {
            attempt = await this.startRepository.insertAttempt(
              { testId, userId, attemptNo, locale, startedAt: now, deadlineAt, pointsPossible },
              tx,
            );
          } catch (error) {
            if (
              this.startRepository.isUniqueViolationOnConstraint(
                error,
                ONE_ACTIVE_ATTEMPT_CONSTRAINT,
              )
            ) {
              throwAttemptsDomainError(ErrorCode.ATTEMPT_ALREADY_ACTIVE);
            }
            if (this.startRepository.isUniqueViolation(error)) {
              throw new AttemptNumberRaceError();
            }
            throw error;
          }

          const insertedQuestions = await this.startRepository.insertAttemptQuestions(
            frozenQuestions.map((question, index) => ({
              attemptId: attempt.id,
              questionId: question.questionId,
              sortOrder: index,
              pointsPossible: question.pointsPossible,
              prompt: question.prompt,
              translationFallback: question.translationFallback,
            })),
            tx,
          );
          const idByQuestionId = new Map(insertedQuestions.map((row) => [row.questionId, row.id]));

          const freezeInputs: FreezeQuestionInput[] = frozenQuestions.map((question) => {
            const attemptQuestionId = idByQuestionId.get(question.questionId);
            if (!attemptQuestionId) {
              throw new Error(
                `attempt start: no inserted attempt_question row for question ${question.questionId}`,
              );
            }
            return {
              attemptQuestionId,
              questionId: question.questionId,
              questionType: question.type,
              options: question.options,
            };
          });

          const { optionRows, answerKeyRows } = buildFrozenSnapshotRows(
            freezeInputs,
            correctnessSourceRows,
            shortAnswerKeySourceRows,
          );

          await this.snapshotWrite.insertAttemptQuestionOptions(optionRows, tx);
          await this.snapshotWrite.insertAttemptQuestionAnswerKeys(answerKeyRows, tx);

          // Built AND strict-parsed HERE, inside the transaction — see the class header.
          const response: AttemptStartResponse = {
            attemptId: attempt.id,
            testId,
            attemptNo,
            startedAt: now.toISOString(),
            deadlineAt: deadlineAt ? deadlineAt.toISOString() : null,
            serverTime: now.toISOString(),
            pointsPossible,
            questions: frozenQuestions.map((question, index) => {
              const attemptQuestionId = idByQuestionId.get(question.questionId);
              if (!attemptQuestionId) {
                throw new Error(
                  `attempt start: no inserted attempt_question row for question ${question.questionId}`,
                );
              }
              const base = {
                attemptQuestionId,
                type: question.type,
                sortOrder: index,
                pointsPossible: question.pointsPossible,
                prompt: question.prompt,
                translationFallback: question.translationFallback,
              };
              return question.type === 'short_answer'
                ? base
                : {
                    ...base,
                    options: question.options.map((option) => ({
                      id: option.optionId,
                      text: option.text,
                    })),
                  };
            }),
          };
          return attemptStartResponseSchema.parse(response);
        });
        break;
      } catch (error) {
        if (error instanceof AttemptNumberRaceError) {
          continue;
        }
        throw error;
      }
    }

    if (!outcome) {
      throw new Error(
        `attempt start: exhausted ${MAX_ATTEMPT_NUMBER_RETRIES} retries resolving an attempt_no race for test ${testId}`,
      );
    }
    return outcome;
  }
}
