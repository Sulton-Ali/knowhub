import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';

import type { Difficulty, LocaleCode, QuestionType } from '@knowhub/contracts';

import type { DbClient } from '../db/client';
import { DRIZZLE } from '../db/db.constants';
import {
  question_option_translations,
  question_options,
  question_translations,
  questions,
  test_questions,
  tests,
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
 *
 * T4 adds `findTestConfigForAttemptStart` and `listPoolEntries` below: neither touches a
 * secret column (`tests` and `test_questions` carry no correctness flag or answer key of
 * their own), so they stay in this file rather than spawning a fourth one — this file's
 * own header already named T4/attempt-start as its caller.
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

/** The test-config fields attempt start needs — no secret column, no translation. */
export type AttemptStartTestConfig = {
  id: string;
  status: string;
  originalLocale: LocaleCode;
  timeLimitSeconds: number | null;
  questionCount: number;
  maxAttempts: number | null;
  shuffleQuestions: boolean;
  shuffleOptions: boolean;
  availableFrom: Date | null;
  availableTo: Date | null;
};

/** One pool entry — what attempt start samples from. `pointsOverride` wins over the
 * live question's own `points` when set (docs/04-DATA-MODEL.md § 6). */
export type AttemptStartPoolEntry = {
  questionId: string;
  sortOrder: number;
  pointsOverride: number | null;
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

  /** Not-soft-deleted only — a soft-deleted or absent test is `undefined`, mapped to
   * `404 NOT_FOUND` by the caller, same rule as `AssessmentRepository.findTestById`. */
  async findTestConfigForAttemptStart(testId: string): Promise<AttemptStartTestConfig | undefined> {
    const [row] = await this.dbClient.db
      .select({
        id: tests.id,
        status: tests.status,
        originalLocale: tests.originalLocale,
        timeLimitSeconds: tests.timeLimitSeconds,
        questionCount: tests.questionCount,
        maxAttempts: tests.maxAttempts,
        shuffleQuestions: tests.shuffleQuestions,
        shuffleOptions: tests.shuffleOptions,
        availableFrom: tests.availableFrom,
        availableTo: tests.availableTo,
      })
      .from(tests)
      .where(and(eq(tests.id, testId), sql`${tests.deletedAt} IS NULL`))
      .limit(1);
    return row;
  }

  /**
   * The pool a NEW attempt samples from — `questions.is_active = false` removes a
   * question from this list (owner ruling, 2026-08-08, docs/04-DATA-MODEL.md § 6): a
   * teacher deactivating a question must not leave it eligible for a fresh attempt to
   * draw. This is NOT the same list `AssessmentRepository.listPoolEntries` (authoring)
   * returns — that one shows the pool as configured, inactive questions included, because
   * a teacher editing the pool needs to see everything they put in it. An attempt already
   * frozen is unaffected either way: it reads its own `attempt_questions` snapshot, never
   * this live list, so deactivating a question mid-exam cannot touch a paper already
   * handed out. `poolSize` callers derive from `.length` here, so `POOL_TOO_SMALL` counts
   * only active questions too — a pool of 20 with 15 deactivated must fail, not silently
   * sample from the remaining 5.
   */
  async listPoolEntries(testId: string): Promise<AttemptStartPoolEntry[]> {
    return this.dbClient.db
      .select({
        questionId: test_questions.questionId,
        sortOrder: test_questions.sortOrder,
        pointsOverride: test_questions.pointsOverride,
      })
      .from(test_questions)
      .innerJoin(questions, eq(test_questions.questionId, questions.id))
      .where(and(eq(test_questions.testId, testId), eq(questions.isActive, true)))
      .orderBy(asc(test_questions.sortOrder));
  }
}
