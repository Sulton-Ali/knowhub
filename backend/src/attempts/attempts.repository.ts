import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, inArray } from 'drizzle-orm';

import type { AttemptStatus, LocaleCode, QuestionType } from '@knowhub/contracts';

import type { DbClient } from '../db/client';
import { DRIZZLE } from '../db/db.constants';
import { question_translations, questions, tests } from '../db/schema/assessment.schema';
import {
  attempt_answers,
  attempt_question_answer_keys,
  attempt_question_options,
  attempt_questions,
  test_attempts,
} from '../db/schema/attempts.schema';
import { resolveAssessmentTranslation, type LocaleTagged } from './attempt-locale';
import { assertSnapshotComplete } from './attempts-snapshot-invariant';

/**
 * Attempt-safe reads only (ADR-007 / AGENTS.md hard rule 3): every query in this file is
 * an explicit column projection, and none of them selects the option correctness flag,
 * the short-answer key, the prompt/option explanation, or a recorded answer's grading
 * result. This file is deliberately NOT on the `scripts/guards.sh` secret column
 * allow-list — the answer-secrecy grep guard must be free to fire on it. Reads that
 * legitimately need those columns live in `attempts-grading.repository.ts` instead,
 * which is on the allow-list and used only by grading and post-submit review. Writing
 * the secret columns at attempt start goes through `attempts-snapshot-write.repository.ts`
 * instead — a third, write-only file, so this one never needs write access to them.
 *
 * `AssessmentAttemptSafeRepository.findQuestionsForAttemptByIds` (backend/src/assessment)
 * is the sibling read for the LIVE question bank, used when an attempt is started to
 * build the frozen snapshot. This repository reads the frozen snapshot itself
 * (`attempt_questions` / `attempt_question_options` / `attempt_question_answer_keys` /
 * `attempt_answers`), used by resume and by answer validation. The one live table this
 * file also reads is `question_translations`, for the prompt text — `attempt_questions`
 * freezes no prompt of its own (docs/04-DATA-MODEL.md § 7) — and that read is an explicit
 * `{questionId, locale, prompt}` projection that never selects `explanation`.
 *
 * A note on the key-set tests in `attempts.integration.test.ts`: the options and answers
 * returned below are the projected DB rows themselves, unreconstructed, so a projection
 * widened to a bare `select()` shows up immediately as an extra key. The top-level
 * question object is instead built field-by-field from several sources (the join, the
 * resolved prompt), which is a second, independent line of defence — that object simply
 * cannot carry a field nobody named in the literal, regardless of what any upstream query
 * selects. Both are real protections; only the first is something a test can fail on.
 */

export type AttemptSafeOptionRow = {
  id: string;
  attemptQuestionId: string;
  optionId: string;
  sortOrder: number;
  text: string;
};

export type AttemptSafeQuestionRow = {
  id: string;
  attemptId: string;
  questionId: string;
  questionType: QuestionType;
  sortOrder: number;
  pointsPossible: number;
  prompt: string;
  /** Present (non-empty) for choice/true_false questions; empty for short_answer. */
  options: AttemptSafeOptionRow[];
};

export type AttemptSummaryRow = {
  id: string;
  testId: string;
  userId: string;
  status: AttemptStatus;
  locale: LocaleCode;
  startedAt: Date;
  deadlineAt: Date | null;
  submittedAt: Date | null;
};

export type AttemptAnswerSafeRow = {
  id: string;
  attemptId: string;
  attemptQuestionId: string;
  selectedOptionIds: string[];
  textAnswer: string | null;
  answeredAt: Date;
};

@Injectable()
export class AttemptsRepository {
  constructor(@Inject(DRIZZLE) private readonly dbClient: DbClient) {}

  /**
   * The attempt itself — status, deadline and owner — for the ownership and
   * server-authoritative deadline checks every attempt-serving endpoint needs (ADR-007).
   * `test_attempts` carries no secret column, so this is a plain explicit projection, no
   * invariant to enforce.
   */
  async findAttemptById(attemptId: string): Promise<AttemptSummaryRow | undefined> {
    const [row] = await this.dbClient.db
      .select({
        id: test_attempts.id,
        testId: test_attempts.testId,
        userId: test_attempts.userId,
        status: test_attempts.status,
        locale: test_attempts.locale,
        startedAt: test_attempts.startedAt,
        deadlineAt: test_attempts.deadlineAt,
        submittedAt: test_attempts.submittedAt,
      })
      .from(test_attempts)
      .where(eq(test_attempts.id, attemptId));
    if (!row) {
      return undefined;
    }
    return { ...row, status: row.status as AttemptStatus };
  }

  /**
   * The frozen paper for one attempt, in sort order — what attempt start, resume and
   * answer validation all read from. Throws `AttemptSnapshotIncompleteError` if a
   * choice/true_false question has zero frozen option rows, or a short_answer question
   * has zero frozen key rows: a snapshot write that missed a question type must surface
   * as an error here, never as a silent zero at grading time.
   */
  async findAttemptPaper(attemptId: string): Promise<AttemptSafeQuestionRow[]> {
    const questionRows = await this.dbClient.db
      .select({
        id: attempt_questions.id,
        attemptId: attempt_questions.attemptId,
        questionId: attempt_questions.questionId,
        sortOrder: attempt_questions.sortOrder,
        pointsPossible: attempt_questions.pointsPossible,
        questionType: questions.type,
      })
      .from(attempt_questions)
      .innerJoin(questions, eq(attempt_questions.questionId, questions.id))
      .where(eq(attempt_questions.attemptId, attemptId))
      .orderBy(asc(attempt_questions.sortOrder));

    const attemptQuestionIds = questionRows.map((row) => row.id);
    if (attemptQuestionIds.length === 0) {
      return [];
    }

    const optionRows = await this.dbClient.db
      .select({
        id: attempt_question_options.id,
        attemptQuestionId: attempt_question_options.attemptQuestionId,
        optionId: attempt_question_options.optionId,
        sortOrder: attempt_question_options.sortOrder,
        text: attempt_question_options.text,
      })
      .from(attempt_question_options)
      .where(inArray(attempt_question_options.attemptQuestionId, attemptQuestionIds))
      .orderBy(asc(attempt_question_options.sortOrder));

    // Existence-only projection: confirms a key row was frozen for this attempt_question
    // without reading the key value itself, which belongs only to the grading read.
    const answerKeyRows = await this.dbClient.db
      .select({ attemptQuestionId: attempt_question_answer_keys.attemptQuestionId })
      .from(attempt_question_answer_keys)
      .where(inArray(attempt_question_answer_keys.attemptQuestionId, attemptQuestionIds));

    // The prompt is not frozen anywhere (docs/04-DATA-MODEL.md § 7 — only option text and
    // the short-answer key are) — so it is resolved live, the same locale chain as the
    // options were resolved with at snapshot time. `{questionId, locale, prompt}` is an
    // explicit projection: `explanation` never leaves this query.
    const [localeRow] = await this.dbClient.db
      .select({ attemptLocale: test_attempts.locale, testOriginalLocale: tests.originalLocale })
      .from(test_attempts)
      .innerJoin(tests, eq(test_attempts.testId, tests.id))
      .where(eq(test_attempts.id, attemptId));
    if (!localeRow) {
      // The FK chain (attempt_questions -> test_attempts) makes this unreachable in
      // practice — questionRows is non-empty, so test_attempts must have a matching row.
      throw new Error(`test_attempts ${attemptId} missing while resolving its frozen paper`);
    }

    const promptRows = await this.dbClient.db
      .select({
        questionId: question_translations.questionId,
        locale: question_translations.locale,
        prompt: question_translations.prompt,
      })
      .from(question_translations)
      .where(
        inArray(
          question_translations.questionId,
          questionRows.map((row) => row.questionId),
        ),
      );

    const optionsByAttemptQuestion = new Map<string, AttemptSafeOptionRow[]>();
    for (const row of optionRows) {
      const list = optionsByAttemptQuestion.get(row.attemptQuestionId) ?? [];
      list.push(row);
      optionsByAttemptQuestion.set(row.attemptQuestionId, list);
    }

    const answerKeyExists = new Set(answerKeyRows.map((row) => row.attemptQuestionId));

    const promptTranslationsByQuestion = new Map<
      string,
      (LocaleTagged & { questionId: string; prompt: string })[]
    >();
    for (const row of promptRows) {
      const list = promptTranslationsByQuestion.get(row.questionId) ?? [];
      list.push(row);
      promptTranslationsByQuestion.set(row.questionId, list);
    }

    return questionRows.map((row) => {
      const questionType = row.questionType as QuestionType;
      const options = optionsByAttemptQuestion.get(row.id) ?? [];

      assertSnapshotComplete(row.id, questionType, options.length > 0, answerKeyExists.has(row.id));

      const resolvedPrompt = resolveAssessmentTranslation(
        promptTranslationsByQuestion.get(row.questionId) ?? [],
        localeRow.attemptLocale,
        localeRow.testOriginalLocale,
      );
      if (resolvedPrompt === undefined) {
        throw new Error(`question ${row.questionId} has no prompt translation in any locale`);
      }

      return {
        id: row.id,
        attemptId: row.attemptId,
        questionId: row.questionId,
        questionType,
        sortOrder: row.sortOrder,
        pointsPossible: row.pointsPossible,
        prompt: resolvedPrompt.translation.prompt,
        options,
      };
    });
  }

  /**
   * The valid option id set frozen for one attempt_question, scoped to the attempt it
   * belongs to — what an answer write (T5) checks a submitted `selectedOptionIds` entry
   * against. `attempt_answers` carries both `attempt_id` and `attempt_question_id` with
   * no CHECK that they agree, and `selected_option_ids` has no FK at all
   * (docs/04-DATA-MODEL.md § 7), so taking `attemptId` here — not just
   * `attemptQuestionId` — makes an ownership mismatch return no valid options instead of
   * relying on a separate check nobody is forced to write.
   */
  async findAttemptQuestionOptionIds(
    attemptId: string,
    attemptQuestionId: string,
  ): Promise<string[]> {
    const rows = await this.dbClient.db
      .select({ optionId: attempt_question_options.optionId })
      .from(attempt_question_options)
      .innerJoin(
        attempt_questions,
        eq(attempt_question_options.attemptQuestionId, attempt_questions.id),
      )
      .where(
        and(
          eq(attempt_questions.attemptId, attemptId),
          eq(attempt_questions.id, attemptQuestionId),
        ),
      )
      .orderBy(asc(attempt_question_options.sortOrder));
    return rows.map((row) => row.optionId);
  }

  /**
   * Recorded answers for one attempt — what resume shows back to the student. Ordered by
   * `answeredAt` then `id` (a full tiebreaker, not just "whatever Postgres returns"):
   * Phase 5's Done-when bar is that reopening an attempt restores the IDENTICAL paper, and
   * an unordered read is not identical across two requests.
   * `attempt_answers`'s own grading-result columns are `NULL` until grading, so they
   * cannot carry a live secret during an in-progress attempt by construction; this method
   * still projects them out explicitly rather than relying on that NULL-ness, because a
   * future change to when grading runs must not turn a bare `select()` here into a leak.
   */
  async findRecordedAnswers(attemptId: string): Promise<AttemptAnswerSafeRow[]> {
    return this.dbClient.db
      .select({
        id: attempt_answers.id,
        attemptId: attempt_answers.attemptId,
        attemptQuestionId: attempt_answers.attemptQuestionId,
        selectedOptionIds: attempt_answers.selectedOptionIds,
        textAnswer: attempt_answers.textAnswer,
        answeredAt: attempt_answers.answeredAt,
      })
      .from(attempt_answers)
      .where(eq(attempt_answers.attemptId, attemptId))
      .orderBy(asc(attempt_answers.answeredAt), asc(attempt_answers.id));
  }
}
