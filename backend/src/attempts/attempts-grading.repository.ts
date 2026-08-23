import { Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray } from 'drizzle-orm';

import type { LocaleCode, MatchMode, QuestionType } from '@knowhub/contracts';

import type { DbExecutor } from '../audit/audit.repository';
import type { DbClient } from '../db/client';
import { DRIZZLE } from '../db/db.constants';
import { question_translations, questions } from '../db/schema/assessment.schema';
import {
  attempt_question_answer_keys,
  attempt_question_options,
  attempt_questions,
} from '../db/schema/attempts.schema';
import { assertSnapshotComplete } from './attempts-snapshot-invariant';

/**
 * The ONLY repository methods anywhere permitted to read the frozen answer key, the
 * frozen option-correctness flag, or the explanation text (ADR-007 / AGENTS.md hard rule
 * 3) — hence this file, and only this file, is on the `scripts/guards.sh` secret column
 * allow-list. A caller may only reach this repository from the grading transaction (T6)
 * or a post-submit review read, both of which run after `status != 'in_progress'` — never
 * from attempt start, resume or answer validation, which all use `attempts.repository.ts`
 * instead. Freezing the secret columns at attempt start is a WRITE, not a read, and goes
 * through `attempts-snapshot-write.repository.ts` instead — never through here.
 *
 * `findCorrectOptionIds` (T6-E2) is the ONE method here that takes an `executor` — the
 * others below predate the grading transaction's executor-scoping requirement and are
 * unaffected by it (see the class's other two methods for why: `findGradingKeysForAttemptQuestionIds`
 * also returns the short-answer key, which `AttemptsMarkingService` already resolves
 * SQL-only through its own repository instead — a tension flagged, not this task's to fix
 * — and `findExplanationsForQuestionIds` only ever serves the POST-submit review read,
 * which needs no transaction). `findCorrectOptionIds` lives here rather than in
 * `attempts-grading-read.repository.ts` (the sibling file for the grading transaction's
 * SAFE reads) precisely BECAUSE it reads a protected column: this file is already
 * authorised for exactly that, so adding it here creates no new blanket-exempt file, and
 * `attempts-grading-read.repository.ts` stays genuinely safe — no protected token at all,
 * so `scripts/guards.sh`'s grep still watches it in full (owner ruling, 2026-08-22).
 */

export type AttemptGradingKey = {
  attemptQuestionId: string;
  /** Empty for `short_answer` questions. */
  correctOptionIds: string[];
  /** Empty for choice/true_false questions. */
  answerKeys: { matchMode: MatchMode; answerNorm: string }[];
};

export type QuestionExplanationRow = {
  questionId: string;
  locale: LocaleCode;
  explanation: string | null;
};

export type AttemptReviewCorrectAnswer = {
  attemptQuestionId: string;
  /**
   * What `AttemptSubmitResponse.review[].correctAnswer` shows, ALREADY RESOLVED: frozen
   * option ids for the three option-based types, and the teacher's readable key text for
   * `short_answer`. Resolved here rather than in the caller on purpose — which column a
   * type's correct answer lives in is answer-key knowledge, and this is the one file
   * authorised to hold it (ADR-007). A caller that had to choose between two fields would
   * be a caller that could choose wrong, and would have to name the columns to do it.
   */
  correctAnswer: string[];
};

export type CorrectOptionIdsRow = {
  attemptQuestionId: string;
  /** Never empty — an `attemptQuestionId` with zero correct options is simply absent
   * from the returned array. The caller must NOT read that absence as an empty correct
   * set: for an option-based type it means the frozen snapshot is corrupt, and an empty
   * set would mark a cleared answer CORRECT with full points. T6-E2's grading loop throws
   * `GradingCorrectOptionsMissingError` instead, and only excuses `short_answer`, which
   * has no options by construction. */
  correctOptionIds: string[];
};

@Injectable()
export class AttemptsGradingRepository {
  constructor(@Inject(DRIZZLE) private readonly dbClient: DbClient) {}

  /**
   * Takes ATTEMPT_question ids (frozen paper rows), not live question ids — see
   * `findExplanationsForQuestionIds` below for the one that takes live question ids.
   * Confusing the two mis-scores a student, so the name says which.
   *
   * Throws `AttemptSnapshotIncompleteError` on the same missing-snapshot condition
   * `attempts.repository.ts` checks: this method learns the question type via the same
   * `questions` join, so a choice question with zero frozen option rows (or a
   * short_answer question with zero frozen key rows) is a hard error here too, never a
   * silent `correctOptionIds: []` that grades the question 0 with no signal.
   */
  async findGradingKeysForAttemptQuestionIds(
    attemptQuestionIds: string[],
  ): Promise<AttemptGradingKey[]> {
    if (attemptQuestionIds.length === 0) {
      return [];
    }

    const attemptQuestionRows = await this.dbClient.db
      .select({ id: attempt_questions.id, questionType: questions.type })
      .from(attempt_questions)
      .innerJoin(questions, eq(attempt_questions.questionId, questions.id))
      .where(inArray(attempt_questions.id, attemptQuestionIds));

    const optionRows = await this.dbClient.db
      .select({
        attemptQuestionId: attempt_question_options.attemptQuestionId,
        optionId: attempt_question_options.optionId,
        isCorrect: attempt_question_options.isCorrect,
      })
      .from(attempt_question_options)
      .where(inArray(attempt_question_options.attemptQuestionId, attemptQuestionIds));

    const keyRows = await this.dbClient.db
      .select({
        attemptQuestionId: attempt_question_answer_keys.attemptQuestionId,
        matchMode: attempt_question_answer_keys.matchMode,
        answerNorm: attempt_question_answer_keys.answerNorm,
      })
      .from(attempt_question_answer_keys)
      .where(inArray(attempt_question_answer_keys.attemptQuestionId, attemptQuestionIds));

    const correctOptionsByAttemptQuestion = new Map<string, string[]>();
    const optionRowExistsFor = new Set<string>();
    for (const row of optionRows) {
      optionRowExistsFor.add(row.attemptQuestionId);
      if (!row.isCorrect) {
        continue;
      }
      const list = correctOptionsByAttemptQuestion.get(row.attemptQuestionId) ?? [];
      list.push(row.optionId);
      correctOptionsByAttemptQuestion.set(row.attemptQuestionId, list);
    }

    const answerKeysByAttemptQuestion = new Map<
      string,
      { matchMode: MatchMode; answerNorm: string }[]
    >();
    const answerKeyExistsFor = new Set<string>();
    for (const row of keyRows) {
      answerKeyExistsFor.add(row.attemptQuestionId);
      const list = answerKeysByAttemptQuestion.get(row.attemptQuestionId) ?? [];
      list.push({ matchMode: row.matchMode as MatchMode, answerNorm: row.answerNorm });
      answerKeysByAttemptQuestion.set(row.attemptQuestionId, list);
    }

    return attemptQuestionRows.map((row) => {
      const questionType = row.questionType as QuestionType;
      assertSnapshotComplete(
        row.id,
        questionType,
        optionRowExistsFor.has(row.id),
        answerKeyExistsFor.has(row.id),
      );

      return {
        attemptQuestionId: row.id,
        correctOptionIds: correctOptionsByAttemptQuestion.get(row.id) ?? [],
        answerKeys: answerKeysByAttemptQuestion.get(row.id) ?? [],
      };
    });
  }

  /** Takes LIVE question ids, not attempt_question ids — see the method above. */
  async findExplanationsForQuestionIds(questionIds: string[]): Promise<QuestionExplanationRow[]> {
    if (questionIds.length === 0) {
      return [];
    }

    return this.dbClient.db
      .select({
        questionId: question_translations.questionId,
        locale: question_translations.locale,
        explanation: question_translations.explanation,
      })
      .from(question_translations)
      .where(inArray(question_translations.questionId, questionIds));
  }

  /**
   * T7-A: the REVIEW half of the frozen answer key — which options were correct, and the
   * answer key's READABLE text — for a batch of attempt_question ids. Feeds
   * `AttemptSubmitResponse.review[].correctAnswer`, which docs/05-API.md and
   * `GET /attempts/{id}/review` are the only two places a correct answer is ever returned,
   * and only once the attempt is graded.
   *
   * Reads `answer_text`, NEVER `answer_norm` (docs/05-API.md § the review endpoint, and
   * docs/04-DATA-MODEL.md § 6): `answer_norm` is a MARKING key — case-folded, accent
   * stripped, whitespace collapsed — and showing it to a student displays a mangled version
   * of the teacher's answer as if it were the answer. `findGradingKeysForAttemptQuestionIds`
   * above returns `answer_norm` precisely because it feeds MARKING; the two must not be
   * swapped, which is why this is a separate method rather than a flag on that one.
   *
   * Unlike `findCorrectOptionIds`, this takes no executor and binds to `this.dbClient.db`:
   * its caller reads an attempt that is already terminal, so there is no in-flight
   * transaction whose row lock it must share. Nothing it reads can change under it —
   * everything here was frozen at attempt start.
   *
   * **Reaching this method at all is a caller-side promise that the attempt is not
   * `in_progress`.** docs/05-API.md is explicit that the status check comes BEFORE the read,
   * not alongside it; `AttemptsSubmitService` is where that check lives.
   */
  async findReviewCorrectAnswers(
    attemptQuestionIds: string[],
  ): Promise<AttemptReviewCorrectAnswer[]> {
    if (attemptQuestionIds.length === 0) {
      return [];
    }

    const optionRows = await this.dbClient.db
      .select({
        attemptQuestionId: attempt_question_options.attemptQuestionId,
        optionId: attempt_question_options.optionId,
      })
      .from(attempt_question_options)
      .where(
        and(
          inArray(attempt_question_options.attemptQuestionId, attemptQuestionIds),
          eq(attempt_question_options.isCorrect, true),
        ),
      );

    const keyRows = await this.dbClient.db
      .select({
        attemptQuestionId: attempt_question_answer_keys.attemptQuestionId,
        answerText: attempt_question_answer_keys.answerText,
      })
      .from(attempt_question_answer_keys)
      .where(inArray(attempt_question_answer_keys.attemptQuestionId, attemptQuestionIds));

    const byAttemptQuestion = new Map<string, string[]>();
    const push = (id: string, value: string): void => {
      const list = byAttemptQuestion.get(id) ?? [];
      list.push(value);
      byAttemptQuestion.set(id, list);
    };

    // An attempt_question is one type or the other, never both, so these two loops cannot
    // contribute to the same entry — `assertSnapshotComplete` (called by the grading reads
    // on the same tables) is what rules out a row that has neither.
    for (const row of optionRows) {
      push(row.attemptQuestionId, row.optionId);
    }
    for (const row of keyRows) {
      push(row.attemptQuestionId, row.answerText);
    }

    return [...byAttemptQuestion.entries()].map(([attemptQuestionId, correctAnswer]) => ({
      attemptQuestionId,
      correctAnswer,
    }));
  }

  /**
   * T6-E2: the frozen correct-option-id set for a batch of attempt_question ids, the ONE
   * piece of secret data `AttemptsGradingService`'s grading loop needs in Node —
   * `attempt-marking.ts`'s pure `markOptionBasedAnswer` compares it against the student's
   * `selectedOptionIds` (ADR-007 permits this in Node during grading; unlike short-answer
   * matching, this comparison is not SQL-only). Reads ONLY `attempt_question_options`, by
   * design: it never touches `attempt_question_answer_keys`, so a short-answer question's
   * key value never has a reason to reach this method's caller — that stays exclusively
   * `AttemptsShortAnswerMarkingRepository`'s job (docs/04-DATA-MODEL.md § 7, "the answer
   * key never has to enter the Node process at all").
   *
   * Takes `executor` with NO default, unlike this class's other two methods — the caller
   * is `AttemptsGradingService`'s ONE grading transaction, and a read on a different
   * pooled connection from `lockAttemptForGrading`'s row lock is not protected by it (same
   * reasoning as `attempts-grading-write.repository.ts` and
   * `attempts-grading-read.repository.ts`).
   *
   * Does NOT throw on a missing or incomplete snapshot — that invariant
   * (`AttemptSnapshotIncompleteError`) is `AttemptsGradingReadRepository#findGradingPaper`'s
   * job, which already runs an existence-only check over the same table before this method
   * is ever called. This method only resolves WHICH options are correct, for questions
   * already known to have frozen option rows.
   */
  async findCorrectOptionIds(
    executor: DbExecutor,
    attemptQuestionIds: string[],
  ): Promise<CorrectOptionIdsRow[]> {
    if (attemptQuestionIds.length === 0) {
      return [];
    }

    const rows = await executor
      .select({
        attemptQuestionId: attempt_question_options.attemptQuestionId,
        optionId: attempt_question_options.optionId,
      })
      .from(attempt_question_options)
      .where(
        and(
          inArray(attempt_question_options.attemptQuestionId, attemptQuestionIds),
          eq(attempt_question_options.isCorrect, true),
        ),
      );

    const byAttemptQuestion = new Map<string, string[]>();
    for (const row of rows) {
      const list = byAttemptQuestion.get(row.attemptQuestionId) ?? [];
      list.push(row.optionId);
      byAttemptQuestion.set(row.attemptQuestionId, list);
    }

    return [...byAttemptQuestion.entries()].map(([attemptQuestionId, correctOptionIds]) => ({
      attemptQuestionId,
      correctOptionIds,
    }));
  }
}
