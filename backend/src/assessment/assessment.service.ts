import { Injectable } from '@nestjs/common';

import {
  ErrorCode,
  type CreateQuestionBankRequest,
  type CreateQuestionRequest,
  type CreateTestRequest,
  type PatchQuestionRequest,
  type PatchTestRequest,
  type QuestionAuthoringListItem,
  type QuestionAuthoringResponse,
  type QuestionBank,
  type QuestionType,
  type ReplaceTestPoolRequest,
  type TestAuthoringDetailResponse,
  type TestAuthoringItem,
} from '@knowhub/contracts';

import type { DbExecutor } from '../audit/audit.repository';
import { generateSlug } from '../content/slug';

import {
  buildCursorPage,
  clampCursorLimit,
  decodeCursor,
  type CursorPageResult,
} from '../http/cursor-pagination';
import {
  assertBankOwner,
  assertTestOwner,
  throwAssessmentDomainError,
} from './assessment-domain.error';
import type {
  BankQuestionsListQuery,
  QuestionBanksListQuery,
  TestsListQuery,
} from './assessment.dto';
import {
  assertPoolLargeEnough,
  assertSaneTestConfig,
  parsePassScorePercent,
} from './assessment-test-config';
import {
  AssessmentRepository,
  type LatestTestReviewRow,
  type QuestionBankRow,
  type QuestionOptionRow,
  type QuestionOptionTranslationRow,
  type QuestionRow,
  type QuestionTranslationRow,
  type ShortAnswerKeyRow,
  type TestRow,
  type TestTranslationRow,
} from './assessment.repository';

function toIso(value: Date): string {
  return value.toISOString();
}

function decodeListCursor(
  cursor: string | undefined,
  fieldName: 'cursor',
): { createdAt: Date; id: string } | undefined {
  if (cursor === undefined || cursor.trim().length === 0) {
    return undefined;
  }
  let payload: Record<string, unknown>;
  try {
    payload = decodeCursor(cursor);
  } catch {
    throwAssessmentDomainError(ErrorCode.VALIDATION_FAILED, {
      fields: [{ path: fieldName, code: 'INVALID_CURSOR' }],
    });
  }
  const createdAtRaw = payload['createdAt'];
  const idRaw = payload['id'];
  if (typeof createdAtRaw !== 'string' || typeof idRaw !== 'string') {
    throwAssessmentDomainError(ErrorCode.VALIDATION_FAILED, {
      fields: [{ path: fieldName, code: 'INVALID_CURSOR' }],
    });
  }
  const createdAt = new Date(createdAtRaw);
  if (Number.isNaN(createdAt.getTime())) {
    throwAssessmentDomainError(ErrorCode.VALIDATION_FAILED, {
      fields: [{ path: fieldName, code: 'INVALID_CURSOR' }],
    });
  }
  return { createdAt, id: idRaw };
}

function decodeTestsListCursor(
  cursor: string | undefined,
): { updatedAt: Date; id: string } | undefined {
  if (cursor === undefined || cursor.trim().length === 0) {
    return undefined;
  }
  let payload: Record<string, unknown>;
  try {
    payload = decodeCursor(cursor);
  } catch {
    throwAssessmentDomainError(ErrorCode.VALIDATION_FAILED, {
      fields: [{ path: 'cursor', code: 'INVALID_CURSOR' }],
    });
  }
  const updatedAtRaw = payload['updatedAt'];
  const idRaw = payload['id'];
  if (typeof updatedAtRaw !== 'string' || typeof idRaw !== 'string') {
    throwAssessmentDomainError(ErrorCode.VALIDATION_FAILED, {
      fields: [{ path: 'cursor', code: 'INVALID_CURSOR' }],
    });
  }
  const updatedAt = new Date(updatedAtRaw);
  if (Number.isNaN(updatedAt.getTime())) {
    throwAssessmentDomainError(ErrorCode.VALIDATION_FAILED, {
      fields: [{ path: 'cursor', code: 'INVALID_CURSOR' }],
    });
  }
  return { updatedAt, id: idRaw };
}

function toIsoNullable(value: Date | null): string | null {
  return value === null ? null : value.toISOString();
}

function mapTestTranslations(translations: TestTranslationRow[]) {
  return translations.map((tr) => ({
    locale: tr.locale,
    title: tr.title,
    slug: tr.slug,
    description: tr.description,
    instructions: tr.instructions,
  }));
}

/**
 * Exported (not just module-private) so `assessment-moderation-read.service.ts` (P7-T14)
 * can reuse the same public-shape mapping for its moderator-facing read, without that
 * file importing anything secret-adjacent — this function only ever touches the public
 * `tests`/`test_translations` columns, never `question_options`/`short_answer_keys`.
 *
 * `latestReview` is a required third argument, not resolved inside this function
 * (owner ruling, 2026-08-30, P7-T18 scope amendment): it needs its own async
 * `moderation_reviews` read (a single `findLatestReview` for one test, or the batched
 * `findLatestReviewsForTestIds` for a `GET /tests` page), and `mapTestItem` itself stays
 * a plain sync mapper over already-fetched rows, same division of labour `pool`/
 * `translations` already follow on the detail response. Callers that KNOW a test has
 * never been reviewed (`createTest`, for a brand-new row) pass `null` directly rather
 * than issuing a lookup that can only ever come back empty.
 */
export function mapTestItem(
  row: TestRow,
  translations: TestTranslationRow[],
  latestReview: TestAuthoringItem['latestReview'],
): TestAuthoringItem {
  return {
    id: row.id,
    authorId: row.authorId,
    categoryId: row.categoryId,
    status: row.status,
    originalLocale: row.originalLocale,
    timeLimitSeconds: row.timeLimitSeconds,
    questionCount: row.questionCount,
    passScorePercent: parsePassScorePercent(row.passScorePercent),
    maxAttempts: row.maxAttempts,
    shuffleQuestions: row.shuffleQuestions,
    shuffleOptions: row.shuffleOptions,
    revealAnswers: row.revealAnswers,
    pointsReward: row.pointsReward,
    grantsCertificate: row.grantsCertificate,
    certificateTemplateId: row.certificateTemplateId,
    availableFrom: toIsoNullable(row.availableFrom),
    availableTo: toIsoNullable(row.availableTo),
    accessLevel: row.accessLevel as TestAuthoringItem['accessLevel'],
    publishedAt: toIsoNullable(row.publishedAt),
    createdAt: toIso(row.createdAt),
    updatedAt: toIso(row.updatedAt),
    translations: mapTestTranslations(translations),
    latestReview,
  };
}

/**
 * Maps `AssessmentRepository#findLatestReview`'s row to `TestAuthoringDetailResponse
 * ['latestReview']` — mirrors `content.service.ts`'s inline mapping for the same field on
 * `ContentAuthoringDetail` field-for-field (owner ruling, 2026-08-30, P7-T16). Exported
 * alongside `mapTestItem` above for the same reason: `assessment-moderation-read.service.ts`
 * (P7-T14) needs the identical public-shape mapping for its moderator-facing read.
 */
export function mapLatestReview(
  latestReview: LatestTestReviewRow | undefined,
): TestAuthoringDetailResponse['latestReview'] {
  return latestReview === undefined
    ? null
    : {
        decision: latestReview.decision as NonNullable<
          TestAuthoringDetailResponse['latestReview']
        >['decision'],
        reason: latestReview.reason,
        createdAt: latestReview.createdAt.toISOString(),
      };
}

function mergedTestConfig(
  row: TestRow,
  patch: PatchTestRequest,
): {
  passScorePercent: number;
  timeLimitSeconds: number | null;
  availableFrom: Date | null;
  availableTo: Date | null;
  grantsCertificate: boolean;
  certificateTemplateId: string | null;
} {
  return {
    passScorePercent: patch.passScorePercent ?? parsePassScorePercent(row.passScorePercent),
    timeLimitSeconds:
      patch.timeLimitSeconds !== undefined ? patch.timeLimitSeconds : row.timeLimitSeconds,
    availableFrom:
      patch.availableFrom !== undefined
        ? patch.availableFrom === null
          ? null
          : new Date(patch.availableFrom)
        : row.availableFrom,
    availableTo:
      patch.availableTo !== undefined
        ? patch.availableTo === null
          ? null
          : new Date(patch.availableTo)
        : row.availableTo,
    grantsCertificate:
      patch.grantsCertificate !== undefined ? patch.grantsCertificate : row.grantsCertificate,
    certificateTemplateId:
      patch.certificateTemplateId !== undefined
        ? patch.certificateTemplateId
        : row.certificateTemplateId,
  };
}

function mapBankRow(row: QuestionBankRow): QuestionBank {
  return {
    id: row.id,
    ownerId: row.ownerId,
    categoryId: row.categoryId,
    name: row.name,
    createdAt: toIso(row.createdAt),
  };
}

function groupByQuestionId<T extends { questionId: string }>(rows: T[]): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const row of rows) {
    const list = map.get(row.questionId) ?? [];
    list.push(row);
    map.set(row.questionId, list);
  }
  return map;
}

function groupByTestId<T extends { testId: string }>(rows: T[]): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const row of rows) {
    const list = map.get(row.testId) ?? [];
    list.push(row);
    map.set(row.testId, list);
  }
  return map;
}

function groupOptionTranslationsByOptionId(
  rows: QuestionOptionTranslationRow[],
): Map<string, QuestionOptionTranslationRow[]> {
  const map = new Map<string, QuestionOptionTranslationRow[]>();
  for (const row of rows) {
    const list = map.get(row.optionId) ?? [];
    list.push(row);
    map.set(row.optionId, list);
  }
  return map;
}

function validateChoiceOptionCount(type: QuestionType, options: unknown[]): void {
  if (type === 'true_false') {
    if (options.length !== 2) {
      throwAssessmentDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: [{ path: 'options', code: 'INVALID_OPTION_COUNT' }],
      });
    }
    return;
  }
  if (type === 'single_choice' || type === 'multi_choice') {
    if (options.length < 2) {
      throwAssessmentDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: [{ path: 'options', code: 'INVALID_OPTION_COUNT' }],
      });
    }
  }
}

function validateChoiceRules(type: QuestionType, options: { isCorrect: boolean }[]): void {
  validateChoiceOptionCount(type, options);
  const correctCount = options.filter((opt) => opt.isCorrect).length;
  if (type === 'single_choice' && correctCount !== 1) {
    throwAssessmentDomainError(ErrorCode.VALIDATION_FAILED, {
      fields: [{ path: 'options', code: 'INVALID_CORRECT_COUNT' }],
    });
  }
  if (type === 'multi_choice' && correctCount < 1) {
    throwAssessmentDomainError(ErrorCode.VALIDATION_FAILED, {
      fields: [{ path: 'options', code: 'NO_CORRECT_OPTION' }],
    });
  }
  if (type === 'true_false') {
    if (correctCount !== 1) {
      throwAssessmentDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: [{ path: 'options', code: 'INVALID_CORRECT_COUNT' }],
      });
    }
  }
}

@Injectable()
export class AssessmentService {
  constructor(private readonly repository: AssessmentRepository) {}

  private async loadOwnedBank(bankId: string, userId: string): Promise<QuestionBankRow> {
    const bank = await this.repository.findBankById(bankId);
    if (bank === undefined) {
      throwAssessmentDomainError(ErrorCode.NOT_FOUND);
    }
    assertBankOwner(bank.ownerId, userId);
    return bank;
  }

  async ensureBankOwner(userId: string, bankId: string): Promise<void> {
    await this.loadOwnedBank(bankId, userId);
  }

  private async loadOwnedQuestion(questionId: string, userId: string): Promise<QuestionRow> {
    const question = await this.repository.findQuestionById(questionId);
    if (question === undefined) {
      throwAssessmentDomainError(ErrorCode.NOT_FOUND);
    }
    const bank = await this.repository.findBankById(question.bankId);
    if (bank === undefined) {
      throwAssessmentDomainError(ErrorCode.NOT_FOUND);
    }
    assertBankOwner(bank.ownerId, userId);
    return question;
  }

  async createBank(ownerId: string, body: CreateQuestionBankRequest): Promise<QuestionBank> {
    const row = await this.repository.insertBank({
      ownerId,
      categoryId: body.categoryId,
      name: body.name,
    });
    return mapBankRow(row);
  }

  async listBanks(
    ownerId: string,
    query: QuestionBanksListQuery,
  ): Promise<CursorPageResult<QuestionBank>> {
    const limit = clampCursorLimit(query.limit);
    const after = decodeListCursor(query.cursor, 'cursor');

    const rows = await this.repository.listBanksPaginated({
      ownerId,
      limit: limit + 1,
      after,
    });

    return buildCursorPage({
      items: rows.map(mapBankRow),
      limit,
      toCursorPayload: (item) => ({ createdAt: item.createdAt, id: item.id }),
    });
  }

  async createQuestion(
    userId: string,
    bankId: string,
    body: CreateQuestionRequest,
  ): Promise<QuestionAuthoringResponse> {
    await this.loadOwnedBank(bankId, userId);

    if (body.type === 'short_answer') {
      if (body.shortAnswerKeys.length < 1) {
        throwAssessmentDomainError(ErrorCode.VALIDATION_FAILED, {
          fields: [{ path: 'shortAnswerKeys', code: 'INVALID_SHORT_ANSWER' }],
        });
      }
    } else {
      validateChoiceRules(body.type, body.options);
    }

    const row = await this.repository.insertQuestionWithNested(
      {
        bankId,
        authorId: userId,
        type: body.type,
        difficulty: body.difficulty,
        points: body.points,
      },
      body.translations.map((tr) => ({
        locale: tr.locale,
        prompt: tr.prompt,
        explanation: tr.explanation ?? null,
      })),
      body.type === 'short_answer'
        ? undefined
        : body.options.map((opt) => ({
            sortOrder: opt.sortOrder,
            isCorrect: opt.isCorrect,
            translations: opt.translations.map((tr) => ({
              locale: tr.locale,
              text: tr.text,
            })),
          })),
      body.type === 'short_answer'
        ? body.shortAnswerKeys.map((entry) => ({
            matchMode: entry.matchMode,
            key: entry.key,
          }))
        : undefined,
    );

    return this.buildAuthoringResponse(row, body);
  }

  async listBankQuestions(
    userId: string,
    bankId: string,
    query: BankQuestionsListQuery,
  ): Promise<CursorPageResult<QuestionAuthoringListItem>> {
    await this.loadOwnedBank(bankId, userId);
    const limit = clampCursorLimit(query.limit);
    const after = decodeListCursor(query.cursor, 'cursor');

    const rows = await this.repository.listQuestionsByBankPaginated({
      bankId,
      limit: limit + 1,
      after,
    });

    const questionIds = rows.map((row) => row.id);
    const translationRows = await this.repository.listTranslationsForQuestionIds(questionIds);
    const translationsByQuestion = groupByQuestionId(translationRows);

    const items = rows.map((row) =>
      this.mapListItem(row, translationsByQuestion.get(row.id) ?? []),
    );

    return buildCursorPage({
      items,
      limit,
      toCursorPayload: (item) => ({ createdAt: item.createdAt, id: item.id }),
    });
  }

  async patchQuestion(
    userId: string,
    questionId: string,
    body: PatchQuestionRequest,
  ): Promise<QuestionAuthoringResponse> {
    const existing = await this.loadOwnedQuestion(questionId, userId);

    let replacedShortAnswerKeys: ShortAnswerKeyRow[] | undefined;

    if (body.options !== undefined && body.shortAnswerKeys !== undefined) {
      throwAssessmentDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: [{ path: 'options', code: 'CONFLICTING_PATCH_FIELDS' }],
      });
    }

    if (body.options !== undefined) {
      if (existing.type === 'short_answer') {
        throwAssessmentDomainError(ErrorCode.VALIDATION_FAILED, {
          fields: [{ path: 'options', code: 'INVALID_FOR_TYPE' }],
        });
      }
      validateChoiceRules(existing.type, body.options);
      await this.repository.replaceQuestionOptions(
        questionId,
        body.options.map((opt) => ({
          sortOrder: opt.sortOrder,
          isCorrect: opt.isCorrect,
          translations: opt.translations.map((tr) => ({
            locale: tr.locale,
            text: tr.text,
          })),
        })),
      );
    }

    if (body.shortAnswerKeys !== undefined) {
      if (existing.type !== 'short_answer') {
        throwAssessmentDomainError(ErrorCode.VALIDATION_FAILED, {
          fields: [{ path: 'shortAnswerKeys', code: 'INVALID_FOR_TYPE' }],
        });
      }
      if (body.shortAnswerKeys.length < 1) {
        throwAssessmentDomainError(ErrorCode.VALIDATION_FAILED, {
          fields: [{ path: 'shortAnswerKeys', code: 'INVALID_SHORT_ANSWER' }],
        });
      }
      replacedShortAnswerKeys = await this.repository.replaceShortAnswerKeys(
        questionId,
        body.shortAnswerKeys.map((entry) => ({
          matchMode: entry.matchMode,
          key: entry.key,
        })),
      );
    }

    if (body.difficulty !== undefined || body.points !== undefined || body.isActive !== undefined) {
      await this.repository.updateQuestionFields(questionId, {
        difficulty: body.difficulty,
        points: body.points,
        isActive: body.isActive,
      });
    }

    if (body.translations !== undefined && body.translations.length > 0) {
      await this.repository.upsertQuestionTranslationPatches(questionId, body.translations);
    }

    const refreshed = await this.repository.findQuestionById(questionId);
    if (refreshed === undefined) {
      throwAssessmentDomainError(ErrorCode.NOT_FOUND);
    }
    const response = await this.loadAuthoringResponse(refreshed);
    if (body.shortAnswerKeys !== undefined) {
      return this.echoShortAnswerKeys(response, body.shortAnswerKeys, replacedShortAnswerKeys);
    }
    return response;
  }

  async deleteQuestion(userId: string, questionId: string): Promise<void> {
    await this.loadOwnedQuestion(questionId, userId);
    await this.repository.deleteQuestion(questionId);
  }

  private async loadOwnedTest(testId: string, userId: string): Promise<TestRow> {
    const row = await this.repository.findTestById(testId);
    if (row === undefined) {
      throwAssessmentDomainError(ErrorCode.NOT_FOUND);
    }
    assertTestOwner(row.authorId, userId);
    return row;
  }

  /**
   * `draft` and `rejected` are both editable — `03-ARCHITECTURE.md` § 2's state diagram
   * has `rejected --> draft: teacher edits` for every type this module can reject, tests
   * included, so a rejected test is not a dead end. Mirrors
   * `ContentService#assertEditable`. The transition back to `draft` itself happens in the
   * caller (`reopenIfRejected`), not here — this only gate-keeps which statuses may be
   * mutated at all.
   */
  private assertDraftTestEditable(row: TestRow): void {
    if (row.status !== 'draft' && row.status !== 'rejected') {
      throwAssessmentDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: [{ path: 'status', code: 'NOT_EDITABLE' }],
      });
    }
  }

  /**
   * Moves a `rejected` test back to `draft` as part of a teacher's edit, per the state
   * diagram cited above. A no-op for anything already `draft`. Mirrors
   * `ContentService#reopenIfRejected` — called only after the write it accompanies has
   * actually succeeded, never before (see `patchTest`/`replaceTestPool` below and the
   * MINOR-7 lesson on `ContentService#upsertTranslation`).
   */
  private async reopenIfRejected(row: TestRow): Promise<TestRow> {
    if (row.status !== 'rejected') {
      return row;
    }
    const reopened = await this.repository.updateTestFields(row.id, { status: 'draft' });
    return reopened ?? row;
  }

  private async assertTestReadyForReview(row: TestRow, executor?: DbExecutor): Promise<void> {
    const originalTranslation = await this.repository.findTestTranslation(
      row.id,
      row.originalLocale,
      executor,
    );
    if (originalTranslation === undefined) {
      throwAssessmentDomainError(ErrorCode.MISSING_TRANSLATION);
    }

    const poolSize = await this.repository.countPoolQuestions(row.id, executor);
    assertPoolLargeEnough(poolSize, row.questionCount);
  }

  private async resolveTranslationSlugs(
    entries: { locale: string; title: string; slug?: string }[],
    excludeTestId?: string,
  ): Promise<{ locale: string; title: string; slug: string }[]> {
    const resolved: { locale: string; title: string; slug: string }[] = [];
    for (const entry of entries) {
      const slug = entry.slug ?? generateSlug(entry.title);
      if (
        await this.repository.isTestSlugTaken(
          entry.locale as TestAuthoringItem['originalLocale'],
          slug,
          excludeTestId,
        )
      ) {
        throwAssessmentDomainError(ErrorCode.SLUG_TAKEN);
      }
      resolved.push({ locale: entry.locale, title: entry.title, slug });
    }
    return resolved;
  }

  async createTest(authorId: string, body: CreateTestRequest): Promise<TestAuthoringItem> {
    assertSaneTestConfig({
      passScorePercent: body.passScorePercent,
      timeLimitSeconds: body.timeLimitSeconds ?? null,
      availableFrom: body.availableFrom ? new Date(body.availableFrom) : null,
      availableTo: body.availableTo ? new Date(body.availableTo) : null,
      grantsCertificate: body.grantsCertificate,
      certificateTemplateId: body.certificateTemplateId ?? null,
    });

    const slugsResolved = await this.resolveTranslationSlugs(body.translations);

    let row: TestRow;
    try {
      row = await this.repository.insertTestWithTranslations(
        {
          authorId,
          categoryId: body.categoryId,
          originalLocale: body.originalLocale,
          timeLimitSeconds: body.timeLimitSeconds ?? null,
          questionCount: body.questionCount,
          passScorePercent: body.passScorePercent,
          maxAttempts: body.maxAttempts ?? null,
          shuffleQuestions: body.shuffleQuestions,
          shuffleOptions: body.shuffleOptions,
          revealAnswers: body.revealAnswers,
          pointsReward: body.pointsReward,
          grantsCertificate: body.grantsCertificate,
          certificateTemplateId: body.certificateTemplateId ?? null,
          availableFrom: body.availableFrom ? new Date(body.availableFrom) : null,
          availableTo: body.availableTo ? new Date(body.availableTo) : null,
          accessLevel: body.accessLevel,
        },
        slugsResolved.map((tr, index) => ({
          locale: body.translations[index]!.locale,
          title: tr.title,
          slug: tr.slug,
          description: body.translations[index]!.description ?? null,
          instructions: body.translations[index]!.instructions ?? null,
        })),
      );
    } catch (error) {
      if (this.repository.isUniqueViolation(error)) {
        throwAssessmentDomainError(ErrorCode.SLUG_TAKEN);
      }
      throw error;
    }

    const translations = await this.repository.listTestTranslations(row.id);
    // A freshly inserted test cannot already have a `moderation_reviews` row — its own
    // ID did not exist for anything to reference before this call — so `null` needs no
    // lookup, unlike every other `mapTestItem` call site below.
    return mapTestItem(row, translations, null);
  }

  async listTests(
    authorId: string,
    query: TestsListQuery,
  ): Promise<CursorPageResult<TestAuthoringItem>> {
    const limit = clampCursorLimit(query.limit);
    const after = decodeTestsListCursor(query.cursor);

    const rows = await this.repository.listTestsPaginated({
      authorId,
      limit: limit + 1,
      after,
    });

    const testIds = rows.map((row) => row.id);
    const translationRows = await this.repository.listTestTranslationsForTestIds(testIds);
    const translationsByTest = groupByTestId(translationRows);
    // One batched query for the whole page (P7-T18 scope amendment) — see
    // `AssessmentRepository#findLatestReviewsForTestIds`'s own doc comment for why this
    // is not a per-row `findLatestReview` call.
    const latestReviewsByTest = await this.repository.findLatestReviewsForTestIds(testIds);

    const items = rows.map((row) =>
      mapTestItem(
        row,
        translationsByTest.get(row.id) ?? [],
        mapLatestReview(latestReviewsByTest.get(row.id)),
      ),
    );

    return buildCursorPage({
      items,
      limit,
      toCursorPayload: (item) => ({ updatedAt: item.updatedAt, id: item.id }),
    });
  }

  async patchTest(
    userId: string,
    testId: string,
    body: PatchTestRequest,
  ): Promise<TestAuthoringItem> {
    const existing = await this.loadOwnedTest(testId, userId);
    this.assertDraftTestEditable(existing);

    assertSaneTestConfig(mergedTestConfig(existing, body));

    if (body.translations !== undefined) {
      for (const patch of body.translations) {
        if (patch.slug !== undefined) {
          if (await this.repository.isTestSlugTaken(patch.locale, patch.slug, testId)) {
            throwAssessmentDomainError(ErrorCode.SLUG_TAKEN);
          }
        }
        if (patch.title !== undefined && patch.slug === undefined) {
          const generated = generateSlug(patch.title);
          if (await this.repository.isTestSlugTaken(patch.locale, generated, testId)) {
            throwAssessmentDomainError(ErrorCode.SLUG_TAKEN);
          }
        }
      }
    }

    let row: TestRow | undefined;
    try {
      row = await this.repository.updateTestFields(testId, {
        // Bundled into this same atomic `UPDATE` — see `reopenIfRejected`'s doc comment.
        // Forcing `status` onto the patch also means a translations-only edit of a
        // rejected test still reopens it, rather than hitting `updateTestFields`'s
        // no-op-when-empty short circuit.
        status: existing.status === 'rejected' ? 'draft' : undefined,
        categoryId: body.categoryId,
        accessLevel: body.accessLevel,
        timeLimitSeconds: body.timeLimitSeconds,
        questionCount: body.questionCount,
        passScorePercent: body.passScorePercent,
        maxAttempts: body.maxAttempts,
        shuffleQuestions: body.shuffleQuestions,
        shuffleOptions: body.shuffleOptions,
        revealAnswers: body.revealAnswers,
        pointsReward: body.pointsReward,
        grantsCertificate: body.grantsCertificate,
        certificateTemplateId: body.certificateTemplateId,
        availableFrom:
          body.availableFrom !== undefined
            ? body.availableFrom === null
              ? null
              : new Date(body.availableFrom)
            : undefined,
        availableTo:
          body.availableTo !== undefined
            ? body.availableTo === null
              ? null
              : new Date(body.availableTo)
            : undefined,
      });

      if (body.translations !== undefined && body.translations.length > 0) {
        await this.repository.upsertTestTranslationPatches(
          testId,
          body.translations.map((patch) => ({
            locale: patch.locale,
            title: patch.title,
            slug: patch.slug ?? (patch.title !== undefined ? generateSlug(patch.title) : undefined),
            description: patch.description,
            instructions: patch.instructions,
          })),
        );
      }
    } catch (error) {
      if (this.repository.isUniqueViolation(error)) {
        throwAssessmentDomainError(ErrorCode.SLUG_TAKEN);
      }
      throw error;
    }

    const refreshed = row ?? (await this.repository.findTestById(testId));
    if (refreshed === undefined) {
      throwAssessmentDomainError(ErrorCode.NOT_FOUND);
    }
    const translations = await this.repository.listTestTranslations(testId);
    const latestReview = mapLatestReview(await this.repository.findLatestReview(testId));
    return mapTestItem(refreshed, translations, latestReview);
  }

  async replaceTestPool(
    userId: string,
    testId: string,
    body: ReplaceTestPoolRequest,
  ): Promise<TestAuthoringDetailResponse> {
    const row = await this.loadOwnedTest(testId, userId);
    this.assertDraftTestEditable(row);

    const uniqueIds = body.questionIds;
    const seen = new Set<string>();
    for (const id of uniqueIds) {
      if (seen.has(id)) {
        throwAssessmentDomainError(ErrorCode.VALIDATION_FAILED, {
          fields: [{ path: 'questionIds', code: 'DUPLICATE_QUESTION_ID' }],
        });
      }
      seen.add(id);
    }

    if (uniqueIds.length > 0) {
      const owned = await this.repository.filterQuestionIdsOwnedByUser(uniqueIds, userId);
      if (owned.size !== uniqueIds.length) {
        throwAssessmentDomainError(ErrorCode.VALIDATION_FAILED, {
          fields: [{ path: 'questionIds', code: 'INVALID_QUESTION_ID' }],
        });
      }
    }

    await this.repository.replaceTestPool(testId, uniqueIds);
    const reopened = await this.reopenIfRejected(row);

    const poolRows = await this.repository.listPoolEntries(testId);
    const translations = await this.repository.listTestTranslations(testId);
    const latestReview = mapLatestReview(await this.repository.findLatestReview(testId));
    return {
      ...mapTestItem(reopened, translations, latestReview),
      pool: poolRows.map((entry) => ({
        questionId: entry.questionId,
        sortOrder: entry.sortOrder,
        pointsOverride: entry.pointsOverride,
      })),
    };
  }

  async submitTest(userId: string, testId: string): Promise<TestAuthoringItem> {
    const row = await this.loadOwnedTest(testId, userId);
    if (row.status !== 'draft') {
      throwAssessmentDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: [{ path: 'status', code: 'INVALID_TRANSITION' }],
      });
    }

    await this.assertTestReadyForReview(row);

    const updated = await this.repository.submitTestForReview(testId);
    const translations = await this.repository.listTestTranslations(testId);
    // A `draft` test can still carry an OLD decision — e.g. it was `rejected`, then
    // reopened by an edit and is only now being resubmitted — so this needs a real
    // lookup, unlike `createTest`'s brand-new row.
    const latestReview = mapLatestReview(await this.repository.findLatestReview(testId));
    return mapTestItem(updated, translations, latestReview);
  }

  /**
   * `in_review` → `published`. Called both directly (`POST /tests/{id}/publish`, which
   * now delegates to `ModerationService#decide()` too — no separate code path of its
   * own) and by `decide()` itself, which passes its own open transaction, joining this
   * into the same atomic unit as the `moderation_reviews` insert — owner ruling,
   * 2026-08-29, "decide() owns ONE transaction". No transaction is opened HERE either
   * way; a standalone call (`executor` omitted) just takes its own pool connection for
   * each read, same as any other unwrapped repository call. MAJOR-2 fix: no separate
   * `status !== 'in_review'` pre-check any more — it gave the race loser two different
   * outcomes (`400 INVALID_TRANSITION` here vs `409 ALREADY_DECIDED` from the atomic
   * gate) depending on timing. `publishTest`'s `WHERE status = 'in_review'` is the only
   * gate now: wrong status and a lost concurrent decision both land on the same `409
   * ALREADY_DECIDED` here — a missing test is still its own, earlier `404 NOT_FOUND` from
   * `findTestById` above, not folded into this gate.
   */
  async publishTest(
    _moderatorUserId: string,
    testId: string,
    executor?: DbExecutor,
  ): Promise<TestAuthoringItem> {
    const row = await this.repository.findTestById(testId, executor);
    if (row === undefined) {
      throwAssessmentDomainError(ErrorCode.NOT_FOUND);
    }

    await this.assertTestReadyForReview(row, executor);

    const publishedAt = new Date();
    const updated = await this.repository.publishTest(testId, publishedAt, executor);
    if (updated === undefined) {
      throwAssessmentDomainError(ErrorCode.ALREADY_DECIDED);
    }
    const translations = await this.repository.listTestTranslations(testId, executor);
    // `latestReview: null`, not a `findLatestReview` read (Opus review, 2026-08-30,
    // P7-T18 post-merge fix) — this return value is never observed by any caller: a
    // standalone route call now delegates to `decide()`, which returns its own
    // `mapReviewRow(reviewRow)`, and `decide()`'s internal `applyApprove` call discards
    // this method's return value outright. Reading `moderation_reviews` here would also
    // have been semantically wrong for any FUTURE consumer of this return value — inside
    // `decide()`'s transaction, called before its own `insertReview`, it could only ever
    // see the review BEFORE this decision, not the one being recorded. Mirrors
    // `createTest`'s `null` for the same "unobservable value" reason, and drops a
    // sequential `moderation_reviews` scan that used to run on every moderation decision
    // while the `tests` row lock was held.
    return mapTestItem(updated, translations, null);
  }

  /**
   * `in_review` → `rejected` — the moderation module's reject/changes_requested decision
   * (`backend/src/moderation`) calls this directly rather than duplicating the
   * transition; no controller route exists for it on `/tests` (docs/05-API.md § Moderation
   * only names `POST /moderation/{targetType}/{id}/reject`). Same `executor`/MAJOR-2
   * notes as `publishTest` above.
   */
  async rejectTest(
    _moderatorUserId: string,
    testId: string,
    executor?: DbExecutor,
  ): Promise<TestAuthoringItem> {
    const row = await this.repository.findTestById(testId, executor);
    if (row === undefined) {
      throwAssessmentDomainError(ErrorCode.NOT_FOUND);
    }

    const updated = await this.repository.rejectTest(testId, executor);
    if (updated === undefined) {
      throwAssessmentDomainError(ErrorCode.ALREADY_DECIDED);
    }
    const translations = await this.repository.listTestTranslations(testId, executor);
    // `latestReview: null` — same "never observed, and would have been the WRONG review
    // anyway" reasoning as `publishTest` above, not repeated here.
    return mapTestItem(updated, translations, null);
  }

  private mapListItem(
    row: QuestionRow,
    translations: QuestionTranslationRow[],
  ): QuestionAuthoringListItem {
    return {
      id: row.id,
      bankId: row.bankId,
      authorId: row.authorId,
      type: row.type,
      difficulty: row.difficulty,
      points: row.points,
      isActive: row.isActive,
      timesAnswered: row.timesAnswered,
      timesCorrect: row.timesCorrect,
      createdAt: toIso(row.createdAt),
      translations: translations.map((tr) => ({
        locale: tr.locale,
        prompt: tr.prompt,
        explanation: tr.explanation,
      })),
    };
  }

  private async loadAuthoringResponse(row: QuestionRow): Promise<QuestionAuthoringResponse> {
    const translationRows = await this.repository.listAuthoringTranslationsForQuestionIds([row.id]);
    const optionRows = await this.repository.listOptionsForQuestionIds([row.id]);
    const optionIds = optionRows.map((opt) => opt.id);
    const optionTranslationRows =
      await this.repository.listOptionTranslationsForOptionIds(optionIds);
    const keyRows = await this.repository.listShortAnswerKeysForQuestionIds([row.id]);

    return this.mapAuthoringResponse(
      row,
      translationRows,
      optionRows,
      optionTranslationRows,
      keyRows,
    );
  }

  private mapAuthoringResponse(
    row: QuestionRow,
    translations: QuestionTranslationRow[],
    options: QuestionOptionRow[],
    optionTranslations: QuestionOptionTranslationRow[],
    keys: ShortAnswerKeyRow[],
  ): QuestionAuthoringResponse {
    const optionTranslationsByOption = groupOptionTranslationsByOptionId(optionTranslations);

    return {
      id: row.id,
      bankId: row.bankId,
      authorId: row.authorId,
      type: row.type,
      difficulty: row.difficulty,
      points: row.points,
      isActive: row.isActive,
      timesAnswered: row.timesAnswered,
      timesCorrect: row.timesCorrect,
      createdAt: toIso(row.createdAt),
      translations: translations.map((tr) => ({
        locale: tr.locale,
        prompt: tr.prompt,
        explanation: tr.explanation,
      })),
      options: options
        .slice()
        .sort((a, b) => a.sortOrder - b.sortOrder)
        .map((opt) => ({
          id: opt.id,
          sortOrder: opt.sortOrder,
          isCorrect: opt.isCorrect,
          translations: (optionTranslationsByOption.get(opt.id) ?? []).map((tr) => ({
            locale: tr.locale,
            text: tr.text,
          })),
        })),
      shortAnswerKeys: keys.map((entry) => ({
        id: entry.id,
        matchMode:
          entry.matchMode as QuestionAuthoringResponse['shortAnswerKeys'][number]['matchMode'],
        key: '',
      })),
    };
  }

  private async buildAuthoringResponse(
    row: QuestionRow,
    createBody: CreateQuestionRequest,
  ): Promise<QuestionAuthoringResponse> {
    const loaded = await this.loadAuthoringResponse(row);
    if (createBody.type === 'short_answer') {
      return this.echoShortAnswerKeys(loaded, createBody.shortAnswerKeys);
    }
    return loaded;
  }

  private echoShortAnswerKeys(
    response: QuestionAuthoringResponse,
    submitted: { matchMode: string; key: string }[],
    insertedInOrder?: ShortAnswerKeyRow[],
  ): QuestionAuthoringResponse {
    const idSource = insertedInOrder !== undefined ? insertedInOrder : response.shortAnswerKeys;
    return {
      ...response,
      shortAnswerKeys: submitted.map((entry, index) => ({
        id: idSource[index]?.id ?? response.shortAnswerKeys[index]?.id ?? '',
        matchMode:
          entry.matchMode as QuestionAuthoringResponse['shortAnswerKeys'][number]['matchMode'],
        key: entry.key,
      })),
    };
  }
}
