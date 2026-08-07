import { Inject, Injectable } from '@nestjs/common';
import { asc, inArray } from 'drizzle-orm';

import type { Difficulty, LocaleCode, QuestionType } from '@knowhub/contracts';

import type { DbClient } from '../db/client';
import { DRIZZLE } from '../db/db.constants';
import {
  question_option_translations,
  question_options,
  question_translations,
  questions,
} from '../db/schema/assessment.schema';

/**
 * Attempt-safe read of the LIVE question bank (ADR-007 / AGENTS.md hard rule 3): every
 * query below is an explicit column projection that structurally omits the option
 * correctness flag, the short-answer key, and the prompt's explanation. Used by attempt
 * start (T4) to sample and snapshot a paper.
 *
 * Deliberately its own file, separate from `assessment.repository.ts`: that file is on
 * the `scripts/guards.sh` secret column allow-list for its authoring WRITE path, and the
 * allow-list matches by file — hosting this read there would have exempted it from the
 * answer-secrecy grep guard too. This file is NOT on the allow-list, so an accidental
 * secret column added here is still caught.
 *
 * The frozen-snapshot counterpart (`attempt_questions` / `attempt_question_options` /
 * `attempt_question_answer_keys`, read after an attempt has started) lives in
 * `backend/src/attempts/attempts.repository.ts` instead — this file only ever reads the
 * live `questions` / `question_options` tables.
 */

export type AttemptSafeQuestionTranslation = {
  questionId: string;
  locale: LocaleCode;
  prompt: string;
};

export type AttemptSafeQuestionOptionTranslation = {
  optionId: string;
  locale: LocaleCode;
  text: string;
};

export type AttemptSafeQuestionOption = {
  id: string;
  questionId: string;
  sortOrder: number;
  translations: AttemptSafeQuestionOptionTranslation[];
};

export type AttemptSafeQuestion = {
  id: string;
  bankId: string;
  authorId: string;
  type: QuestionType;
  difficulty: Difficulty;
  points: number;
  isActive: boolean;
  timesAnswered: number;
  timesCorrect: number;
  createdAt: Date;
  translations: AttemptSafeQuestionTranslation[];
  options: AttemptSafeQuestionOption[];
};

@Injectable()
export class AssessmentAttemptSafeRepository {
  constructor(@Inject(DRIZZLE) private readonly dbClient: DbClient) {}

  async findQuestionsForAttemptByIds(questionIds: string[]): Promise<AttemptSafeQuestion[]> {
    if (questionIds.length === 0) {
      return [];
    }

    const questionRows = await this.dbClient.db
      .select({
        id: questions.id,
        bankId: questions.bankId,
        authorId: questions.authorId,
        type: questions.type,
        difficulty: questions.difficulty,
        points: questions.points,
        isActive: questions.isActive,
        timesAnswered: questions.timesAnswered,
        timesCorrect: questions.timesCorrect,
        createdAt: questions.createdAt,
      })
      .from(questions)
      .where(inArray(questions.id, questionIds));

    const translationRows = await this.dbClient.db
      .select({
        questionId: question_translations.questionId,
        locale: question_translations.locale,
        prompt: question_translations.prompt,
      })
      .from(question_translations)
      .where(inArray(question_translations.questionId, questionIds));

    const optionRows = await this.dbClient.db
      .select({
        id: question_options.id,
        questionId: question_options.questionId,
        sortOrder: question_options.sortOrder,
      })
      .from(question_options)
      .where(inArray(question_options.questionId, questionIds))
      .orderBy(asc(question_options.sortOrder));

    const optionIds = optionRows.map((row) => row.id);
    const optionTranslationRows =
      optionIds.length === 0
        ? []
        : await this.dbClient.db
            .select({
              optionId: question_option_translations.optionId,
              locale: question_option_translations.locale,
              text: question_option_translations.text,
            })
            .from(question_option_translations)
            .where(inArray(question_option_translations.optionId, optionIds));

    const translationsByQuestion = new Map<string, AttemptSafeQuestionTranslation[]>();
    for (const row of translationRows) {
      const list = translationsByQuestion.get(row.questionId) ?? [];
      list.push({
        questionId: row.questionId,
        locale: row.locale,
        prompt: row.prompt,
      });
      translationsByQuestion.set(row.questionId, list);
    }

    const optionTranslationsByOption = new Map<string, AttemptSafeQuestionOptionTranslation[]>();
    for (const row of optionTranslationRows) {
      const list = optionTranslationsByOption.get(row.optionId) ?? [];
      list.push({
        optionId: row.optionId,
        locale: row.locale,
        text: row.text,
      });
      optionTranslationsByOption.set(row.optionId, list);
    }

    const optionsByQuestion = new Map<string, AttemptSafeQuestionOption[]>();
    for (const row of optionRows) {
      const list = optionsByQuestion.get(row.questionId) ?? [];
      list.push({
        id: row.id,
        questionId: row.questionId,
        sortOrder: row.sortOrder,
        translations: optionTranslationsByOption.get(row.id) ?? [],
      });
      optionsByQuestion.set(row.questionId, list);
    }

    const order = new Map(questionIds.map((id, index) => [id, index]));
    return questionRows
      .slice()
      .sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0))
      .map((row) => ({
        ...row,
        type: row.type as QuestionType,
        difficulty: row.difficulty as Difficulty,
        translations: translationsByQuestion.get(row.id) ?? [],
        options: optionsByQuestion.get(row.id) ?? [],
      }));
  }
}
