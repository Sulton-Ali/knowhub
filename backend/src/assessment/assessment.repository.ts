import { Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, inArray, lt, ne, or, sql } from 'drizzle-orm';

import type { Difficulty, LocaleCode, MatchMode, QuestionType } from '@knowhub/contracts';

import type { DbExecutor } from '../audit/audit.repository';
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
import { moderation_reviews } from '../db/schema/moderation.schema';

export type QuestionBankRow = typeof question_banks.$inferSelect;
export type QuestionRow = typeof questions.$inferSelect;
export type QuestionTranslationRow = typeof question_translations.$inferSelect;
export type QuestionOptionRow = typeof question_options.$inferSelect;
export type QuestionOptionTranslationRow = typeof question_option_translations.$inferSelect;
export type ShortAnswerKeyRow = typeof short_answer_keys.$inferSelect;

export type TestRow = typeof tests.$inferSelect;
export type TestTranslationRow = typeof test_translations.$inferSelect;
export type TestQuestionRow = typeof test_questions.$inferSelect;

/** Mirrors `ContentRepository`'s `LatestContentReviewRow` (`content.repository.ts`) —
 * same shape, same reasoning, one per module that owns a `latestReview` read. */
export type LatestTestReviewRow = {
  decision: string;
  reason: string | null;
  createdAt: Date;
};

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
  /**
   * `rejected` → `draft` reopen, bundled into the same atomic `UPDATE` as the rest of
   * the patch so it only ever lands alongside a write that actually succeeded (see
   * `AssessmentService`'s `assertDraftTestEditable`/reopen comment — mirrors
   * `ContentService.patchContent`'s placement, not `upsertTranslation`'s pre-fix bug).
   */
  status?: 'draft';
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
            answerText: entry.key.trim(),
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
            answerText: entry.key.trim(),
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

  async findTestById(
    testId: string,
    executor: DbExecutor = this.dbClient.db,
  ): Promise<TestRow | undefined> {
    const [row] = await executor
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

  async listTestTranslations(
    testId: string,
    executor: DbExecutor = this.dbClient.db,
  ): Promise<TestTranslationRow[]> {
    return executor.select().from(test_translations).where(eq(test_translations.testId, testId));
  }

  async findTestTranslation(
    testId: string,
    locale: LocaleCode,
    executor: DbExecutor = this.dbClient.db,
  ): Promise<TestTranslationRow | undefined> {
    const [row] = await executor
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
    if (patch.status !== undefined) {
      set['status'] = patch.status;
    }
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

  async countPoolQuestions(
    testId: string,
    executor: DbExecutor = this.dbClient.db,
  ): Promise<number> {
    const [row] = await executor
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

  /**
   * The latest `moderation_reviews` decision for this test (owner ruling, 2026-08-30,
   * P7-T16), mirroring `ContentRepository#findLatestReview` field-for-field and
   * reasoning-for-reasoning — see that method's own JSDoc. `target_type` is part of the
   * lookup predicate for the same reason: `moderation_reviews` is a shared table across
   * four target types and `target_id` alone is not guaranteed unique across them.
   * `undefined` when this test has never been decided. `executor` defaults to the pool —
   * `publishTest`/`rejectTest` (P7-T18 scope amendment) pass their own open transaction so
   * this read joins it rather than racing the pool mid-transaction, the same MAJOR fix
   * (round 3) their other reads already follow.
   */
  async findLatestReview(
    testId: string,
    executor: DbExecutor = this.dbClient.db,
  ): Promise<LatestTestReviewRow | undefined> {
    const [row] = await executor
      .select({
        decision: moderation_reviews.decision,
        reason: moderation_reviews.reason,
        createdAt: moderation_reviews.createdAt,
      })
      .from(moderation_reviews)
      .where(
        and(eq(moderation_reviews.targetType, 'test'), eq(moderation_reviews.targetId, testId)),
      )
      .orderBy(desc(moderation_reviews.createdAt))
      .limit(1);
    return row;
  }

  /**
   * Batched `findLatestReview` for a `GET /tests` list page — one `moderation_reviews`
   * query for every test ID on the page, "latest per test" resolved in application code
   * (owner ruling, 2026-08-30, P7-T18 scope amendment). Mirrors `ModerationRepository
   * #findLatestReviewRevisionNos`'s same "one query for the page, reduce to latest per
   * group in JS" shape — a `DISTINCT ON` would need its own tie-break `ORDER BY` for no
   * real gain at a page-sized row count. Filtered by `target_type = 'test'` up front
   * (unlike that method, which is deliberately generic across target types) since this
   * repository only ever looks up test IDs — same predicate `findLatestReview` above
   * uses, just batched. A test ID absent from the returned map has never been decided —
   * same "missing means never decided" contract `findLatestReview` uses. `executor`
   * defaults to the pool, for parity with `findLatestReview`'s sibling parameter — no
   * caller passes its own transaction today (`GET /tests` is a plain read), but a future
   * in-transaction caller would otherwise silently take a second pool connection.
   * Tie-broken by `id` (Opus review, 2026-08-30, P7-T18 post-merge fix) when two reviews
   * for the same test share a `created_at` — deterministic, not "whichever the scan
   * happened to visit last".
   */
  async findLatestReviewsForTestIds(
    testIds: string[],
    executor: DbExecutor = this.dbClient.db,
  ): Promise<Map<string, LatestTestReviewRow>> {
    const result = new Map<string, LatestTestReviewRow>();
    if (testIds.length === 0) {
      return result;
    }

    const rows = await executor
      .select({
        testId: moderation_reviews.targetId,
        id: moderation_reviews.id,
        decision: moderation_reviews.decision,
        reason: moderation_reviews.reason,
        createdAt: moderation_reviews.createdAt,
      })
      .from(moderation_reviews)
      .where(
        and(
          eq(moderation_reviews.targetType, 'test'),
          inArray(moderation_reviews.targetId, testIds),
        ),
      );

    const latestByTest = new Map<string, (typeof rows)[number]>();
    for (const row of rows) {
      const existing = latestByTest.get(row.testId);
      if (
        existing === undefined ||
        row.createdAt > existing.createdAt ||
        (row.createdAt.getTime() === existing.createdAt.getTime() && row.id > existing.id)
      ) {
        latestByTest.set(row.testId, row);
      }
    }
    for (const [testId, row] of latestByTest) {
      result.set(testId, { decision: row.decision, reason: row.reason, createdAt: row.createdAt });
    }
    return result;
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

  /**
   * `in_review` → `published`, gated by `status = 'in_review'` in the `WHERE` clause —
   * the atomic concurrency guard for moderation's decide() (see `ModerationService`'s own
   * comment). A losing concurrent decision matches zero rows and gets `undefined` back;
   * the caller (`AssessmentService#publishTest`) maps that to `ALREADY_DECIDED` rather
   * than throwing a bare `Error`. `executor` defaults to the top-level `db` —
   * `ModerationService#decide()` passes its own open transaction so this joins the same
   * atomic unit as the `moderation_reviews` insert (owner ruling, 2026-08-29).
   */
  async publishTest(
    testId: string,
    publishedAt: Date,
    executor: DbExecutor = this.dbClient.db,
  ): Promise<TestRow | undefined> {
    const [row] = await executor
      .update(tests)
      .set({ status: 'published', publishedAt })
      .where(
        and(eq(tests.id, testId), eq(tests.status, 'in_review'), sql`${tests.deletedAt} IS NULL`),
      )
      .returning();
    return row;
  }

  /**
   * `in_review` → `rejected` (moderation reject/changes_requested — `backend/src/moderation`).
   * No search-outbox write: unlike `content_items`/`library_items`, `publishTest` above
   * never writes one either — the `test` search entity (`enums.ts` `searchEntityEnum`) has
   * no outbox producer anywhere in this codebase yet (deferred from Phase 4, per
   * `06-ROADMAP.md`'s Phase 4 carry-forward note: "Meilisearch `tests` index (no outbox
   * wiring in Phase 4)"). Rejecting cannot regress a wiring that does not exist; approving
   * a test through moderation is equally silent on searchability today, which is a
   * pre-existing gap, not one this task introduces — see the T4a report.
   */
  async rejectTest(
    testId: string,
    executor: DbExecutor = this.dbClient.db,
  ): Promise<TestRow | undefined> {
    const [row] = await executor
      .update(tests)
      .set({ status: 'rejected' })
      .where(
        and(eq(tests.id, testId), eq(tests.status, 'in_review'), sql`${tests.deletedAt} IS NULL`),
      )
      .returning();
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
}
