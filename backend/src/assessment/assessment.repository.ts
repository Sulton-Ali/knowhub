import { Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, inArray, lt, ne, or, sql } from 'drizzle-orm';

import type { Difficulty, LocaleCode, MatchMode, QuestionType } from '@knowhub/contracts';

import type { DbClient } from '../db/client';
import { DRIZZLE } from '../db/db.constants';
import {
  question_banks,
  question_option_translations,
  question_options,
  question_translations,
  questions,
  short_answer_keys,
  test_questions,
  test_translations,
  tests,
} from '../db/schema/assessment.schema';

export type QuestionBankRow = typeof question_banks.$inferSelect;
export type QuestionRow = typeof questions.$inferSelect;
export type QuestionTranslationRow = typeof question_translations.$inferSelect;
export type QuestionOptionRow = typeof question_options.$inferSelect;
export type QuestionOptionTranslationRow = typeof question_option_translations.$inferSelect;
export type ShortAnswerKeyRow = typeof short_answer_keys.$inferSelect;

export type TestRow = typeof tests.$inferSelect;
export type TestTranslationRow = typeof test_translations.$inferSelect;
export type TestQuestionRow = typeof test_questions.$inferSelect;

export type InsertQuestionBankInput = {
  ownerId: string;
  categoryId: string;
  name: string;
};

export type InsertQuestionInput = {
  bankId: string;
  authorId: string;
  type: QuestionType;
  difficulty: Difficulty;
  points: number;
};

export type QuestionTranslationInput = {
  locale: LocaleCode;
  prompt: string;
  explanation?: string | null;
};

export type QuestionOptionInput = {
  sortOrder: number;
  isCorrect: boolean;
  translations: { locale: LocaleCode; text: string }[];
};

export type ShortAnswerKeyInput = {
  matchMode: MatchMode;
  key: string;
};

export type ListBanksCursor = {
  createdAt: Date;
  id: string;
};

export type ListBanksParams = {
  ownerId: string;
  limit: number;
  after?: ListBanksCursor;
};

export type ListBankQuestionsCursor = {
  createdAt: Date;
  id: string;
};

export type ListBankQuestionsParams = {
  bankId: string;
  limit: number;
  after?: ListBankQuestionsCursor;
};

export type ListTestsCursor = {
  updatedAt: Date;
  id: string;
};

export type ListTestsParams = {
  authorId: string;
  limit: number;
  after?: ListTestsCursor;
};

export type InsertTestInput = {
  authorId: string;
  categoryId: string;
  originalLocale: LocaleCode;
  timeLimitSeconds: number | null;
  questionCount: number;
  passScorePercent: number;
  maxAttempts: number | null;
  shuffleQuestions: boolean;
  shuffleOptions: boolean;
  revealAnswers: 'never' | 'after_submit' | 'after_test_closes';
  pointsReward: number;
  grantsCertificate: boolean;
  certificateTemplateId: string | null;
  availableFrom: Date | null;
  availableTo: Date | null;
  accessLevel: 'public' | 'registered';
};

export type TestTranslationInput = {
  locale: LocaleCode;
  title: string;
  slug: string;
  description?: string | null;
  instructions?: string | null;
};

export type UpdateTestFieldsPatch = {
  categoryId?: string;
  accessLevel?: 'public' | 'registered';
  timeLimitSeconds?: number | null;
  questionCount?: number;
  passScorePercent?: number;
  maxAttempts?: number | null;
  shuffleQuestions?: boolean;
  shuffleOptions?: boolean;
  revealAnswers?: 'never' | 'after_submit' | 'after_test_closes';
  pointsReward?: number;
  grantsCertificate?: boolean;
  certificateTemplateId?: string | null;
  availableFrom?: Date | null;
  availableTo?: Date | null;
};

/** In-progress attempt reads — no answer keys or explanations (ADR-007). */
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

function answerNormSql(key: string) {
  return sql<string>`lower(kh_unaccent(trim(${key})))`;
}

@Injectable()
export class AssessmentRepository {
  constructor(@Inject(DRIZZLE) private readonly dbClient: DbClient) {}

  async insertBank(input: InsertQuestionBankInput): Promise<QuestionBankRow> {
    const [row] = await this.dbClient.db
      .insert(question_banks)
      .values({
        ownerId: input.ownerId,
        categoryId: input.categoryId,
        name: input.name,
      })
      .returning();
    if (!row) {
      throw new Error('question_banks insert returned no row');
    }
    return row;
  }

  async findBankById(bankId: string): Promise<QuestionBankRow | undefined> {
    const [row] = await this.dbClient.db
      .select()
      .from(question_banks)
      .where(eq(question_banks.id, bankId))
      .limit(1);
    return row;
  }

  async listBanksPaginated(params: ListBanksParams): Promise<QuestionBankRow[]> {
    const conditions = [eq(question_banks.ownerId, params.ownerId)];
    if (params.after !== undefined) {
      conditions.push(
        or(
          lt(question_banks.createdAt, params.after.createdAt),
          and(
            eq(question_banks.createdAt, params.after.createdAt),
            lt(question_banks.id, params.after.id),
          ),
        )!,
      );
    }

    return this.dbClient.db
      .select()
      .from(question_banks)
      .where(and(...conditions))
      .orderBy(desc(question_banks.createdAt), desc(question_banks.id))
      .limit(params.limit);
  }

  async findQuestionById(questionId: string): Promise<QuestionRow | undefined> {
    const [row] = await this.dbClient.db
      .select()
      .from(questions)
      .where(eq(questions.id, questionId))
      .limit(1);
    return row;
  }

  async listQuestionsByBankPaginated(params: ListBankQuestionsParams): Promise<QuestionRow[]> {
    const conditions = [eq(questions.bankId, params.bankId)];
    if (params.after !== undefined) {
      conditions.push(
        or(
          lt(questions.createdAt, params.after.createdAt),
          and(eq(questions.createdAt, params.after.createdAt), lt(questions.id, params.after.id)),
        )!,
      );
    }

    return this.dbClient.db
      .select()
      .from(questions)
      .where(and(...conditions))
      .orderBy(desc(questions.createdAt), desc(questions.id))
      .limit(params.limit);
  }

  async listTranslationsForQuestionIds(questionIds: string[]): Promise<QuestionTranslationRow[]> {
    if (questionIds.length === 0) {
      return [];
    }
    return this.dbClient.db
      .select()
      .from(question_translations)
      .where(inArray(question_translations.questionId, questionIds));
  }

  async listAuthoringTranslationsForQuestionIds(
    questionIds: string[],
  ): Promise<QuestionTranslationRow[]> {
    return this.listTranslationsForQuestionIds(questionIds);
  }

  async listOptionsForQuestionIds(questionIds: string[]): Promise<QuestionOptionRow[]> {
    if (questionIds.length === 0) {
      return [];
    }
    return this.dbClient.db
      .select()
      .from(question_options)
      .where(inArray(question_options.questionId, questionIds))
      .orderBy(asc(question_options.sortOrder));
  }

  async listOptionTranslationsForOptionIds(
    optionIds: string[],
  ): Promise<QuestionOptionTranslationRow[]> {
    if (optionIds.length === 0) {
      return [];
    }
    return this.dbClient.db
      .select()
      .from(question_option_translations)
      .where(inArray(question_option_translations.optionId, optionIds));
  }

  async listShortAnswerKeysForQuestionIds(questionIds: string[]): Promise<ShortAnswerKeyRow[]> {
    if (questionIds.length === 0) {
      return [];
    }
    return this.dbClient.db
      .select()
      .from(short_answer_keys)
      .where(inArray(short_answer_keys.questionId, questionIds))
      .orderBy(asc(short_answer_keys.id));
  }

  async insertQuestionWithNested(
    input: InsertQuestionInput,
    translations: QuestionTranslationInput[],
    options: QuestionOptionInput[] | undefined,
    shortAnswerKeys: ShortAnswerKeyInput[] | undefined,
  ): Promise<QuestionRow> {
    return this.dbClient.db.transaction(async (tx) => {
      const [question] = await tx
        .insert(questions)
        .values({
          bankId: input.bankId,
          authorId: input.authorId,
          type: input.type,
          difficulty: input.difficulty,
          points: input.points,
        })
        .returning();
      if (!question) {
        throw new Error('questions insert returned no row');
      }

      if (translations.length > 0) {
        await tx.insert(question_translations).values(
          translations.map((tr) => ({
            questionId: question.id,
            locale: tr.locale,
            prompt: tr.prompt,
            explanation: tr.explanation ?? null,
          })),
        );
      }

      if (options !== undefined && options.length > 0) {
        for (const opt of options) {
          const [optionRow] = await tx
            .insert(question_options)
            .values({
              questionId: question.id,
              sortOrder: opt.sortOrder,
              isCorrect: opt.isCorrect,
            })
            .returning();
          if (!optionRow) {
            throw new Error('question_options insert returned no row');
          }
          if (opt.translations.length > 0) {
            await tx.insert(question_option_translations).values(
              opt.translations.map((tr) => ({
                optionId: optionRow.id,
                locale: tr.locale,
                text: tr.text,
              })),
            );
          }
        }
      }

      if (shortAnswerKeys !== undefined && shortAnswerKeys.length > 0) {
        await tx.insert(short_answer_keys).values(
          shortAnswerKeys.map((entry) => ({
            questionId: question.id,
            matchMode: entry.matchMode,
            answerNorm: answerNormSql(entry.key),
          })),
        );
      }

      return question;
    });
  }

  async updateQuestionFields(
    questionId: string,
    patch: {
      difficulty?: Difficulty;
      points?: number;
      isActive?: boolean;
    },
  ): Promise<QuestionRow | undefined> {
    const [row] = await this.dbClient.db
      .update(questions)
      .set({
        ...(patch.difficulty !== undefined ? { difficulty: patch.difficulty } : {}),
        ...(patch.points !== undefined ? { points: patch.points } : {}),
        ...(patch.isActive !== undefined ? { isActive: patch.isActive } : {}),
      })
      .where(eq(questions.id, questionId))
      .returning();
    return row;
  }

  async upsertQuestionTranslationPatches(
    questionId: string,
    patches: { locale: LocaleCode; prompt?: string; explanation?: string | null }[],
  ): Promise<void> {
    if (patches.length === 0) {
      return;
    }
    await this.dbClient.db.transaction(async (tx) => {
      for (const patch of patches) {
        const [existing] = await tx
          .select()
          .from(question_translations)
          .where(
            and(
              eq(question_translations.questionId, questionId),
              eq(question_translations.locale, patch.locale),
            ),
          )
          .limit(1);

        if (existing === undefined) {
          if (patch.prompt === undefined) {
            continue;
          }
          await tx.insert(question_translations).values({
            questionId,
            locale: patch.locale,
            prompt: patch.prompt,
            explanation: patch.explanation ?? null,
          });
          continue;
        }

        await tx
          .update(question_translations)
          .set({
            ...(patch.prompt !== undefined ? { prompt: patch.prompt } : {}),
            ...(patch.explanation !== undefined ? { explanation: patch.explanation } : {}),
          })
          .where(
            and(
              eq(question_translations.questionId, questionId),
              eq(question_translations.locale, patch.locale),
            ),
          );
      }
    });
  }

  async replaceQuestionOptions(questionId: string, options: QuestionOptionInput[]): Promise<void> {
    await this.dbClient.db.transaction(async (tx) => {
      await tx.delete(question_options).where(eq(question_options.questionId, questionId));

      for (const opt of options) {
        const [optionRow] = await tx
          .insert(question_options)
          .values({
            questionId,
            sortOrder: opt.sortOrder,
            isCorrect: opt.isCorrect,
          })
          .returning();
        if (!optionRow) {
          throw new Error('question_options insert returned no row');
        }
        if (opt.translations.length > 0) {
          await tx.insert(question_option_translations).values(
            opt.translations.map((tr) => ({
              optionId: optionRow.id,
              locale: tr.locale,
              text: tr.text,
            })),
          );
        }
      }
    });
  }

  async replaceShortAnswerKeys(
    questionId: string,
    keys: ShortAnswerKeyInput[],
  ): Promise<ShortAnswerKeyRow[]> {
    return this.dbClient.db.transaction(async (tx) => {
      await tx.delete(short_answer_keys).where(eq(short_answer_keys.questionId, questionId));
      if (keys.length === 0) {
        return [];
      }
      return tx
        .insert(short_answer_keys)
        .values(
          keys.map((entry) => ({
            questionId,
            matchMode: entry.matchMode,
            answerNorm: answerNormSql(entry.key),
          })),
        )
        .returning();
    });
  }

  async deleteQuestion(questionId: string): Promise<void> {
    await this.dbClient.db.delete(questions).where(eq(questions.id, questionId));
  }

  async insertTestWithTranslations(
    input: InsertTestInput,
    translations: TestTranslationInput[],
  ): Promise<TestRow> {
    return this.dbClient.db.transaction(async (tx) => {
      const [row] = await tx
        .insert(tests)
        .values({
          authorId: input.authorId,
          categoryId: input.categoryId,
          originalLocale: input.originalLocale,
          timeLimitSeconds: input.timeLimitSeconds,
          questionCount: input.questionCount,
          passScorePercent: String(input.passScorePercent),
          maxAttempts: input.maxAttempts,
          shuffleQuestions: input.shuffleQuestions,
          shuffleOptions: input.shuffleOptions,
          revealAnswers: input.revealAnswers,
          pointsReward: input.pointsReward,
          grantsCertificate: input.grantsCertificate,
          certificateTemplateId: input.certificateTemplateId,
          availableFrom: input.availableFrom,
          availableTo: input.availableTo,
          accessLevel: input.accessLevel,
        })
        .returning();
      if (!row) {
        throw new Error('tests insert returned no row');
      }

      if (translations.length > 0) {
        await tx.insert(test_translations).values(
          translations.map((tr) => ({
            testId: row.id,
            locale: tr.locale,
            title: tr.title,
            slug: tr.slug,
            description: tr.description ?? null,
            instructions: tr.instructions ?? null,
          })),
        );
      }

      return row;
    });
  }

  async findTestById(testId: string): Promise<TestRow | undefined> {
    const [row] = await this.dbClient.db
      .select()
      .from(tests)
      .where(and(eq(tests.id, testId), sql`${tests.deletedAt} IS NULL`))
      .limit(1);
    return row;
  }

  async listTestsPaginated(params: ListTestsParams): Promise<TestRow[]> {
    const conditions = [eq(tests.authorId, params.authorId), sql`${tests.deletedAt} IS NULL`];
    if (params.after !== undefined) {
      conditions.push(
        or(
          lt(tests.updatedAt, params.after.updatedAt),
          and(eq(tests.updatedAt, params.after.updatedAt), lt(tests.id, params.after.id)),
        )!,
      );
    }

    return this.dbClient.db
      .select()
      .from(tests)
      .where(and(...conditions))
      .orderBy(desc(tests.updatedAt), desc(tests.id))
      .limit(params.limit);
  }

  async listTestTranslationsForTestIds(testIds: string[]): Promise<TestTranslationRow[]> {
    if (testIds.length === 0) {
      return [];
    }
    return this.dbClient.db
      .select()
      .from(test_translations)
      .where(inArray(test_translations.testId, testIds));
  }

  async listTestTranslations(testId: string): Promise<TestTranslationRow[]> {
    return this.dbClient.db
      .select()
      .from(test_translations)
      .where(eq(test_translations.testId, testId));
  }

  async findTestTranslation(
    testId: string,
    locale: LocaleCode,
  ): Promise<TestTranslationRow | undefined> {
    const [row] = await this.dbClient.db
      .select()
      .from(test_translations)
      .where(and(eq(test_translations.testId, testId), eq(test_translations.locale, locale)))
      .limit(1);
    return row;
  }

  async isTestSlugTaken(
    locale: LocaleCode,
    slug: string,
    excludeTestId?: string,
  ): Promise<boolean> {
    const conditions = [eq(test_translations.locale, locale), eq(test_translations.slug, slug)];
    if (excludeTestId !== undefined) {
      conditions.push(ne(test_translations.testId, excludeTestId));
    }
    const [row] = await this.dbClient.db
      .select({ testId: test_translations.testId })
      .from(test_translations)
      .where(and(...conditions))
      .limit(1);
    return row !== undefined;
  }

  async updateTestFields(
    testId: string,
    patch: UpdateTestFieldsPatch,
  ): Promise<TestRow | undefined> {
    const set: Record<string, unknown> = {};
    if (patch.categoryId !== undefined) {
      set['categoryId'] = patch.categoryId;
    }
    if (patch.accessLevel !== undefined) {
      set['accessLevel'] = patch.accessLevel;
    }
    if (patch.timeLimitSeconds !== undefined) {
      set['timeLimitSeconds'] = patch.timeLimitSeconds;
    }
    if (patch.questionCount !== undefined) {
      set['questionCount'] = patch.questionCount;
    }
    if (patch.passScorePercent !== undefined) {
      set['passScorePercent'] = String(patch.passScorePercent);
    }
    if (patch.maxAttempts !== undefined) {
      set['maxAttempts'] = patch.maxAttempts;
    }
    if (patch.shuffleQuestions !== undefined) {
      set['shuffleQuestions'] = patch.shuffleQuestions;
    }
    if (patch.shuffleOptions !== undefined) {
      set['shuffleOptions'] = patch.shuffleOptions;
    }
    if (patch.revealAnswers !== undefined) {
      set['revealAnswers'] = patch.revealAnswers;
    }
    if (patch.pointsReward !== undefined) {
      set['pointsReward'] = patch.pointsReward;
    }
    if (patch.grantsCertificate !== undefined) {
      set['grantsCertificate'] = patch.grantsCertificate;
    }
    if (patch.certificateTemplateId !== undefined) {
      set['certificateTemplateId'] = patch.certificateTemplateId;
    }
    if (patch.availableFrom !== undefined) {
      set['availableFrom'] = patch.availableFrom;
    }
    if (patch.availableTo !== undefined) {
      set['availableTo'] = patch.availableTo;
    }

    if (Object.keys(set).length === 0) {
      return this.findTestById(testId);
    }

    const [row] = await this.dbClient.db
      .update(tests)
      .set(set)
      .where(and(eq(tests.id, testId), sql`${tests.deletedAt} IS NULL`))
      .returning();
    return row;
  }

  async upsertTestTranslationPatches(
    testId: string,
    patches: {
      locale: LocaleCode;
      title?: string;
      slug?: string;
      description?: string | null;
      instructions?: string | null;
    }[],
  ): Promise<void> {
    if (patches.length === 0) {
      return;
    }
    await this.dbClient.db.transaction(async (tx) => {
      for (const patch of patches) {
        const [existing] = await tx
          .select()
          .from(test_translations)
          .where(
            and(eq(test_translations.testId, testId), eq(test_translations.locale, patch.locale)),
          )
          .limit(1);

        if (existing === undefined) {
          if (patch.title === undefined || patch.slug === undefined) {
            continue;
          }
          await tx.insert(test_translations).values({
            testId,
            locale: patch.locale,
            title: patch.title,
            slug: patch.slug,
            description: patch.description ?? null,
            instructions: patch.instructions ?? null,
          });
          continue;
        }

        await tx
          .update(test_translations)
          .set({
            ...(patch.title !== undefined ? { title: patch.title } : {}),
            ...(patch.slug !== undefined ? { slug: patch.slug } : {}),
            ...(patch.description !== undefined ? { description: patch.description } : {}),
            ...(patch.instructions !== undefined ? { instructions: patch.instructions } : {}),
          })
          .where(
            and(eq(test_translations.testId, testId), eq(test_translations.locale, patch.locale)),
          );
      }
    });
  }

  async countPoolQuestions(testId: string): Promise<number> {
    const [row] = await this.dbClient.db
      .select({ count: sql<number>`count(*)::int` })
      .from(test_questions)
      .where(eq(test_questions.testId, testId));
    return row?.count ?? 0;
  }

  async listPoolEntries(testId: string): Promise<TestQuestionRow[]> {
    return this.dbClient.db
      .select()
      .from(test_questions)
      .where(eq(test_questions.testId, testId))
      .orderBy(asc(test_questions.sortOrder));
  }

  async replaceTestPool(testId: string, questionIds: string[]): Promise<void> {
    await this.dbClient.db.transaction(async (tx) => {
      await tx.delete(test_questions).where(eq(test_questions.testId, testId));
      if (questionIds.length === 0) {
        return;
      }
      await tx.insert(test_questions).values(
        questionIds.map((questionId, index) => ({
          testId,
          questionId,
          sortOrder: index,
        })),
      );
    });
  }

  /**
   * Returns question IDs from the list that exist and belong to a bank owned by `ownerId`.
   */
  async filterQuestionIdsOwnedByUser(questionIds: string[], ownerId: string): Promise<Set<string>> {
    if (questionIds.length === 0) {
      return new Set();
    }
    const rows = await this.dbClient.db
      .select({ questionId: questions.id })
      .from(questions)
      .innerJoin(question_banks, eq(questions.bankId, question_banks.id))
      .where(and(inArray(questions.id, questionIds), eq(question_banks.ownerId, ownerId)));
    return new Set(rows.map((row) => row.questionId));
  }

  async submitTestForReview(testId: string): Promise<TestRow> {
    const [row] = await this.dbClient.db
      .update(tests)
      .set({ status: 'in_review' })
      .where(and(eq(tests.id, testId), eq(tests.status, 'draft'), sql`${tests.deletedAt} IS NULL`))
      .returning();
    if (!row) {
      throw new Error('tests submit update returned no row');
    }
    return row;
  }

  async publishTest(testId: string, publishedAt: Date): Promise<TestRow> {
    const [row] = await this.dbClient.db
      .update(tests)
      .set({ status: 'published', publishedAt })
      .where(
        and(eq(tests.id, testId), eq(tests.status, 'in_review'), sql`${tests.deletedAt} IS NULL`),
      )
      .returning();
    if (!row) {
      throw new Error('tests publish update returned no row');
    }
    return row;
  }

  isUniqueViolation(error: unknown): boolean {
    return (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      (error as { code: string }).code === '23505'
    );
  }

  /**
   * Attempt-safe read: structurally omits `is_correct`, `short_answer_keys.*`, and
   * `question_translations.explanation` (ADR-007).
   */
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
