import { Inject, Injectable } from '@nestjs/common';
import { eq, inArray } from 'drizzle-orm';

import type { LocaleCode, MatchMode, QuestionType } from '@knowhub/contracts';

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
 * The ONLY repository methods anywhere permitted to read the frozen answer key or the
 * explanation text (ADR-007 / AGENTS.md hard rule 3) — hence this file, and only this
 * file, is on the `scripts/guards.sh` secret column allow-list. A caller may only reach
 * this repository from the grading transaction (T6) or a post-submit review read, both of
 * which run after `status != 'in_progress'` — never from attempt start, resume or answer
 * validation, which all use `attempts.repository.ts` instead. Freezing the secret columns
 * at attempt start is a WRITE, not a read, and goes through
 * `attempts-snapshot-write.repository.ts` instead — never through here.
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
}
