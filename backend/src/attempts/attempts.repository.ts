import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, inArray } from 'drizzle-orm';

import type { AttemptStatus, LocaleCode, QuestionType } from '@knowhub/contracts';

import type { DbExecutor } from '../audit/audit.repository';
import type { DbClient } from '../db/client';
import { DRIZZLE } from '../db/db.constants';
import { questions } from '../db/schema/assessment.schema';
import {
  attempt_answers,
  attempt_question_answer_keys,
  attempt_question_options,
  attempt_questions,
  test_attempts,
} from '../db/schema/attempts.schema';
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
 * `attempt_answers`), used by resume and by answer validation. That now includes the
 * prompt: `attempt_questions.prompt` is frozen at attempt start (docs/04-DATA-MODEL.md
 * § 7), and `findAttemptPaper` below reads it from that column only — it does NOT join
 * `question_translations`. A teacher editing a live question's prompt mid-attempt must
 * never change what a student in progress is shown; joining the live table here would
 * silently reopen exactly the hazard `attempt_question_options` exists to close for
 * option text. `questions` is still joined, but only for `type` — never `explanation`.
 * `attempt_questions.translationFallback` is frozen and read the same way, alongside
 * `prompt` — it is the only record of whether the frozen `prompt` came from the attempt's
 * own locale or a fallback one (docs/05-API.md response-conventions rule 4); recomputing it
 * at resume would mean re-reading `question_translations`, exactly what this freeze exists
 * to avoid.
 *
 * A note on the key-set tests in `attempts.integration.test.ts`: the options and answers
 * returned below are the projected DB rows themselves, unreconstructed, so a projection
 * widened to a bare `select()` shows up immediately as an extra key. The top-level
 * question object is instead built field-by-field from several sources (the join, the
 * frozen prompt), which is a second, independent line of defence — that object simply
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
  /** Frozen alongside `prompt` — see `attempt_questions.translationFallback` (schema). */
  translationFallback: boolean;
  /** Present (non-empty) for choice/true_false questions; empty for short_answer. */
  options: AttemptSafeOptionRow[];
};

export type AttemptSummaryRow = {
  id: string;
  testId: string;
  userId: string;
  status: AttemptStatus;
  locale: LocaleCode;
  attemptNo: number;
  startedAt: Date;
  deadlineAt: Date | null;
  submittedAt: Date | null;
  pointsPossible: number;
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
   * The attempt itself — status, deadline, owner, `attemptNo` and `pointsPossible` — for
   * the ownership and server-authoritative deadline checks every attempt-serving endpoint
   * needs (ADR-007), and for the two fields the resume response (T5) must echo back
   * unchanged from what start returned. `test_attempts` carries no secret column, so this
   * is a plain explicit projection, no invariant to enforce.
   */
  async findAttemptById(attemptId: string): Promise<AttemptSummaryRow | undefined> {
    const [row] = await this.dbClient.db
      .select({
        id: test_attempts.id,
        testId: test_attempts.testId,
        userId: test_attempts.userId,
        status: test_attempts.status,
        locale: test_attempts.locale,
        attemptNo: test_attempts.attemptNo,
        startedAt: test_attempts.startedAt,
        deadlineAt: test_attempts.deadlineAt,
        submittedAt: test_attempts.submittedAt,
        pointsPossible: test_attempts.pointsPossible,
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
        prompt: attempt_questions.prompt,
        translationFallback: attempt_questions.translationFallback,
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

    const optionsByAttemptQuestion = new Map<string, AttemptSafeOptionRow[]>();
    for (const row of optionRows) {
      const list = optionsByAttemptQuestion.get(row.attemptQuestionId) ?? [];
      list.push(row);
      optionsByAttemptQuestion.set(row.attemptQuestionId, list);
    }

    const answerKeyExists = new Set(answerKeyRows.map((row) => row.attemptQuestionId));

    return questionRows.map((row) => {
      const questionType = row.questionType as QuestionType;
      const options = optionsByAttemptQuestion.get(row.id) ?? [];

      assertSnapshotComplete(row.id, questionType, options.length > 0, answerKeyExists.has(row.id));

      return {
        id: row.id,
        attemptId: row.attemptId,
        questionId: row.questionId,
        questionType,
        sortOrder: row.sortOrder,
        pointsPossible: row.pointsPossible,
        prompt: row.prompt,
        translationFallback: row.translationFallback,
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
   *
   * Takes an `executor` with NO default: its only caller is the answer write, which now
   * runs entirely inside one transaction holding the attempt's row lock (see
   * `attempts-answers.repository.ts#lockAttemptForAnswerWrite`). A read issued on the pool
   * instead would take a SECOND connection while that transaction holds one, which is both
   * pointless and the exact pattern the grading path's pid pin exists to forbid.
   */
  async findAttemptQuestionOptionIds(
    executor: DbExecutor,
    attemptId: string,
    attemptQuestionId: string,
  ): Promise<string[]> {
    const rows = await executor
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
   * The question TYPE for one `attemptQuestionId`, scoped to `attemptId` — `undefined` if
   * the pair does not match (foreign or nonexistent id). An answer write (T5) calls this
   * FIRST, for two reasons the existence/ownership check `findAttemptQuestionOptionIds`
   * above cannot cover by itself: (1) that method joins through
   * `attempt_question_options` and so returns an empty result for a `short_answer`
   * `attemptQuestionId` regardless of whether it belongs to this attempt (zero option rows
   * either way — a legitimate short-answer question and a foreign or nonexistent id are
   * indistinguishable through that join alone), and (2) the write needs the type anyway, to
   * reject a shape that doesn't match it (owner ruling, 2026-08-09 — a `single_choice`
   * question given two option ids, or a choice question given a `textAnswer`) BEFORE
   * anything reaches the database. Without this check first, an empty `selectedOptionIds`
   * against a foreign or nonexistent `attemptQuestionId` would otherwise either hit the
   * `attempt_answers.attempt_question_id` foreign key (a raw 500) or, worse, silently
   * record an answer under my own `attemptId` for a question that never appeared on my
   * paper (`attempt_answers` has no CHECK that `attempt_id` and `attempt_question_id` agree
   * — docs/04-DATA-MODEL.md § 7). Selects only `type`, no secret column.
   *
   * NOTE — `type` is the one attribute of a paper this reads LIVE rather than frozen
   * (docs/04-DATA-MODEL.md § 7 freezes prompt, option text and points precisely so a
   * mid-attempt edit cannot change what a student sees). That is safe only while two
   * unrelated invariants hold, and a later task relaxing either breaks a student mid-attempt:
   * 1. `type` is create-only — `patchQuestionRequestSchema` (packages/contracts) does not
   *    accept it, so a teacher cannot retype a question under a running attempt and start
   *    rejecting answers the student is entitled to give.
   * 2. `attempt_questions.questionId` is `onDelete: 'restrict'` (db/schema/attempts.schema.ts),
   *    so the `innerJoin` can never lose the row. Were it `cascade` or `set null`, deleting a
   *    bank question would turn a question ON THE STUDENT'S OWN PAPER into a `404`.
   *
   * Takes an `executor` with NO default: its only caller is the answer write, which now
   * runs entirely inside one transaction holding the attempt's row lock (see
   * `attempts-answers.repository.ts#lockAttemptForAnswerWrite`). A read issued on the pool
   * instead would take a SECOND connection while that transaction holds one, which is both
   * pointless and the exact pattern the grading path's pid pin exists to forbid.
   */
  async findAttemptQuestionType(
    executor: DbExecutor,
    attemptId: string,
    attemptQuestionId: string,
  ): Promise<QuestionType | undefined> {
    const [row] = await executor
      .select({ questionType: questions.type })
      .from(attempt_questions)
      .innerJoin(questions, eq(attempt_questions.questionId, questions.id))
      .where(
        and(
          eq(attempt_questions.id, attemptQuestionId),
          eq(attempt_questions.attemptId, attemptId),
        ),
      )
      .limit(1);
    return row ? (row.questionType as QuestionType) : undefined;
  }

  /**
   * Recorded answers for one attempt — what resume shows back to the student. Ordered by
   * the FROZEN PAPER's `sort_order` (joined via `attempt_questions`, not selected — see
   * below), with `id` behind it as a defensive tiebreaker — there is no
   * `UNIQUE (attempt_id, sort_order)` constraint (`attempt_questions` only has
   * `UNIQUE (attempt_id, question_id)`, db/schema/attempts.schema.ts), so nothing in the
   * database guarantees distinct `sort_order` values within an attempt; today they are
   * distinct only because the start service assigns `sort_order` from an in-memory index
   * when it builds the paper. Phase 5's Done-when bar is that reopening an attempt
   * restores the IDENTICAL paper, and ordering by `answered_at` instead (the pre-2026-08-09
   * shape) breaks that the moment a student re-answers an earlier question — its
   * `answered_at` jumps to "now", so the SAME set of answers comes back in a DIFFERENT
   * order on the next resume even though the paper itself never changed. `sort_order` is
   * frozen at attempt start and never changes, so it is the only ordering that stays
   * identical across repeated resumes regardless of answer/re-answer order.
   *
   * The join exists purely to order by a column this table doesn't have — `attempt_questions`
   * contributes nothing to the SELECT list, so this stays as attempt-safe as the plain
   * single-table read it replaces.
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
      .innerJoin(attempt_questions, eq(attempt_answers.attemptQuestionId, attempt_questions.id))
      .where(eq(attempt_answers.attemptId, attemptId))
      .orderBy(asc(attempt_questions.sortOrder), asc(attempt_answers.id));
  }
}
