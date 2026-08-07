import { Inject, Injectable } from '@nestjs/common';
import { inArray } from 'drizzle-orm';

import type { MatchMode } from '@knowhub/contracts';

import type { DbClient } from '../db/client';
import { DRIZZLE } from '../db/db.constants';
import { question_translations } from '../db/schema/assessment.schema';
import {
  attempt_question_answer_keys,
  attempt_question_options,
} from '../db/schema/attempts.schema';

/**
 * The ONLY two repository methods anywhere permitted to read the frozen answer key or
 * the explanation text (ADR-007 / AGENTS.md hard rule 3) — hence this file, and only
 * this file, is on the `scripts/guards.sh` secret column allow-list. A caller may only
 * reach this repository from the grading transaction (T6) or a post-submit review read,
 * both of which run after `status != 'in_progress'` — never from attempt start, resume
 * or answer validation, which all use `attempts.repository.ts` instead.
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
  locale: string;
  explanation: string | null;
};

@Injectable()
export class AttemptsGradingRepository {
  constructor(@Inject(DRIZZLE) private readonly dbClient: DbClient) {}

  async findGradingKeysForQuestionIds(attemptQuestionIds: string[]): Promise<AttemptGradingKey[]> {
    if (attemptQuestionIds.length === 0) {
      return [];
    }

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
    for (const row of optionRows) {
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
    for (const row of keyRows) {
      const list = answerKeysByAttemptQuestion.get(row.attemptQuestionId) ?? [];
      list.push({ matchMode: row.matchMode as MatchMode, answerNorm: row.answerNorm });
      answerKeysByAttemptQuestion.set(row.attemptQuestionId, list);
    }

    return attemptQuestionIds.map((attemptQuestionId) => ({
      attemptQuestionId,
      correctOptionIds: correctOptionsByAttemptQuestion.get(attemptQuestionId) ?? [],
      answerKeys: answerKeysByAttemptQuestion.get(attemptQuestionId) ?? [],
    }));
  }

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
