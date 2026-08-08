import { Inject, Injectable } from '@nestjs/common';

import { ErrorCode, type AttemptStartResponse, type LocaleCode } from '@knowhub/contracts';

import { AssessmentAttemptSafeRepository } from '../assessment/assessment-attempt-safe.repository';
import { AssessmentSnapshotSourceRepository } from '../assessment/assessment-snapshot-source.repository';
import type { DbClient } from '../db/client';
import { DRIZZLE } from '../db/db.constants';
import { assertAttemptEligible } from './attempt-eligibility';
import { resolveAssessmentTranslation } from './attempt-locale';
import { orderOptions, selectAndOrderPoolQuestions } from './attempt-sampling';
import { throwAttemptsDomainError } from './attempts-domain.error';
import {
  AttemptsSnapshotWriteRepository,
  type InsertAttemptQuestionAnswerKeyRow,
  type InsertAttemptQuestionOptionRow,
} from './attempts-snapshot-write.repository';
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
 * `is_correct` / `answer_norm` / `answer_text` pass through this service only to be
 * copied into the frozen write rows — never assigned into anything this method returns.
 * The returned `AttemptStartResponse` is built entirely from prompt/option TEXT and
 * non-secret bookkeeping (ids, sort order, points), which is also why this file needs a
 * `scripts/guards.sh` allow-list entry: it legitimately reads `isCorrect`/`answerNorm`/
 * `answerText` as identifiers, on the way into the freeze, never on the way out.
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
    // the clock mid-request (AGENTS.md hard rule 4).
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

    const [correctnessRows, shortAnswerKeyRows] = await Promise.all([
      this.snapshotSource.findOptionCorrectness(allOptionIds),
      this.snapshotSource.findShortAnswerKeys(shortAnswerQuestionIds),
    ]);
    const correctnessByOption = new Map(correctnessRows.map((row) => [row.id, row.isCorrect]));
    const shortAnswerKeysByQuestion = new Map<string, typeof shortAnswerKeyRows>();
    for (const key of shortAnswerKeyRows) {
      const list = shortAnswerKeysByQuestion.get(key.questionId) ?? [];
      list.push(key);
      shortAnswerKeysByQuestion.set(key.questionId, list);
    }

    type FrozenOption = { optionId: string; sortOrder: number; text: string; isCorrect: boolean };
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
        const isCorrect = correctnessByOption.get(option.id);
        if (isCorrect === undefined) {
          throw new Error(`attempt start: option ${option.id} has no correctness row`);
        }
        return {
          optionId: option.id,
          sortOrder: index,
          text: textResolved.translation.text,
          isCorrect,
        };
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

    let outcome:
      | { attemptId: string; attemptNo: number; attemptQuestionIdByQuestionId: Map<string, string> }
      | undefined;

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

          const optionRows: InsertAttemptQuestionOptionRow[] = [];
          const answerKeyRows: InsertAttemptQuestionAnswerKeyRow[] = [];
          for (const question of frozenQuestions) {
            const attemptQuestionId = idByQuestionId.get(question.questionId);
            if (!attemptQuestionId) {
              throw new Error(
                `attempt start: no inserted attempt_question row for question ${question.questionId}`,
              );
            }
            for (const option of question.options) {
              optionRows.push({
                attemptQuestionId,
                optionId: option.optionId,
                sortOrder: option.sortOrder,
                text: option.text,
                isCorrect: option.isCorrect,
              });
            }
            if (question.type === 'short_answer') {
              for (const key of shortAnswerKeysByQuestion.get(question.questionId) ?? []) {
                answerKeyRows.push({
                  attemptQuestionId,
                  matchMode: key.matchMode,
                  answerNorm: key.answerNorm,
                  answerText: key.answerText,
                });
              }
            }
          }

          await this.snapshotWrite.insertAttemptQuestionOptions(optionRows, tx);
          await this.snapshotWrite.insertAttemptQuestionAnswerKeys(answerKeyRows, tx);

          return {
            attemptId: attempt.id,
            attemptNo,
            attemptQuestionIdByQuestionId: idByQuestionId,
          };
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
    const { attemptId, attemptNo, attemptQuestionIdByQuestionId } = outcome;

    return {
      attemptId,
      testId,
      attemptNo,
      startedAt: now.toISOString(),
      deadlineAt: deadlineAt ? deadlineAt.toISOString() : null,
      serverTime: now.toISOString(),
      pointsPossible,
      questions: frozenQuestions.map((question, index) => {
        const attemptQuestionId = attemptQuestionIdByQuestionId.get(question.questionId);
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
  }
}
