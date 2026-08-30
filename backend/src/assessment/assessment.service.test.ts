import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ErrorCode } from '@knowhub/contracts';

import { AssessmentService } from './assessment.service';
import type { AssessmentRepository } from './assessment.repository';
import type { DbExecutor } from '../audit/audit.repository';

/**
 * A sentinel standing in for `ModerationService#decide()`'s open transaction. Same
 * pool self-deadlock guard as `content.service.test.ts` — `publishTest`/`rejectTest`
 * (and `assertTestReadyForReview` beneath them) must carry this all the way down, never
 * falling back to `this.dbClient.db` (the pool) mid-transaction.
 */
const TX = { __tag: 'tx' } as unknown as DbExecutor;

describe('AssessmentService', () => {
  let repository: AssessmentRepository;
  let service: AssessmentService;

  const bankRow = {
    id: '11111111-1111-4111-8111-111111111111',
    ownerId: 'teacher_1',
    categoryId: '22222222-2222-4222-8222-222222222222',
    name: 'Bank A',
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
  };

  const questionRow = {
    id: '33333333-3333-4333-8333-333333333333',
    bankId: bankRow.id,
    authorId: 'teacher_1',
    type: 'single_choice' as const,
    difficulty: 'medium' as const,
    points: 1,
    isActive: true,
    timesAnswered: 0,
    timesCorrect: 0,
    createdAt: new Date('2026-01-02T00:00:00.000Z'),
  };

  beforeEach(() => {
    repository = {
      findBankById: vi.fn(),
      insertBank: vi.fn(),
      listBanksPaginated: vi.fn(),
      findQuestionById: vi.fn(),
      insertQuestionWithNested: vi.fn(),
      listQuestionsByBankPaginated: vi.fn(),
      listTranslationsForQuestionIds: vi.fn(),
      listAuthoringTranslationsForQuestionIds: vi.fn(),
      listOptionsForQuestionIds: vi.fn(),
      listOptionTranslationsForOptionIds: vi.fn(),
      listShortAnswerKeysForQuestionIds: vi.fn(),
      updateQuestionFields: vi.fn(),
      upsertQuestionTranslationPatches: vi.fn(),
      replaceQuestionOptions: vi.fn(),
      replaceShortAnswerKeys: vi.fn(),
      deleteQuestion: vi.fn(),
      findTestById: vi.fn(),
      insertTestWithTranslations: vi.fn(),
      listTestsPaginated: vi.fn(),
      listTestTranslations: vi.fn(),
      listTestTranslationsForTestIds: vi.fn(),
      findTestTranslation: vi.fn(),
      isTestSlugTaken: vi.fn(),
      updateTestFields: vi.fn(),
      upsertTestTranslationPatches: vi.fn(),
      countPoolQuestions: vi.fn(),
      listPoolEntries: vi.fn(),
      replaceTestPool: vi.fn(),
      filterQuestionIdsOwnedByUser: vi.fn(),
      findLatestReview: vi.fn(async () => undefined),
      findLatestReviewsForTestIds: vi.fn(async () => new Map()),
      submitTestForReview: vi.fn(),
      publishTest: vi.fn(),
      rejectTest: vi.fn(),
      isUniqueViolation: vi.fn(),
    } as unknown as AssessmentRepository;

    service = new AssessmentService(repository);
  });

  it('throws NOT_OWNER when bank owner differs from caller', async () => {
    vi.mocked(repository.findBankById).mockResolvedValue(bankRow);

    await expect(
      service.createQuestion('other_teacher', bankRow.id, {
        type: 'single_choice',
        difficulty: 'easy',
        points: 1,
        translations: [{ locale: 'uz', prompt: 'Q?' }],
        options: [
          {
            sortOrder: 0,
            isCorrect: true,
            translations: [{ locale: 'uz', text: 'A' }],
          },
          {
            sortOrder: 1,
            isCorrect: false,
            translations: [{ locale: 'uz', text: 'B' }],
          },
        ],
      }),
    ).rejects.toMatchObject({ code: ErrorCode.NOT_OWNER });
  });

  it('rejects single_choice with zero correct options', async () => {
    vi.mocked(repository.findBankById).mockResolvedValue(bankRow);

    await expect(
      service.createQuestion('teacher_1', bankRow.id, {
        type: 'single_choice',
        difficulty: 'easy',
        points: 1,
        translations: [{ locale: 'uz', prompt: 'Q?' }],
        options: [
          {
            sortOrder: 0,
            isCorrect: false,
            translations: [{ locale: 'uz', text: 'A' }],
          },
          {
            sortOrder: 1,
            isCorrect: false,
            translations: [{ locale: 'uz', text: 'B' }],
          },
        ],
      }),
    ).rejects.toMatchObject({ code: ErrorCode.VALIDATION_FAILED });
  });

  it('rejects patch options on short_answer question', async () => {
    vi.mocked(repository.findQuestionById).mockResolvedValue({
      ...questionRow,
      type: 'short_answer',
    });
    vi.mocked(repository.findBankById).mockResolvedValue(bankRow);

    await expect(
      service.patchQuestion('teacher_1', questionRow.id, {
        options: [
          {
            sortOrder: 0,
            isCorrect: true,
            translations: [{ locale: 'uz', text: 'A' }],
          },
        ],
      }),
    ).rejects.toMatchObject({ code: ErrorCode.VALIDATION_FAILED });
  });

  it('echoes submitted shortAnswerKeys on patch response', async () => {
    const shortQuestionRow = {
      ...questionRow,
      type: 'short_answer' as const,
    };
    const submittedKey = '  ParIs  ';
    vi.mocked(repository.findQuestionById)
      .mockResolvedValueOnce(shortQuestionRow)
      .mockResolvedValueOnce(shortQuestionRow);
    vi.mocked(repository.findBankById).mockResolvedValue(bankRow);
    vi.mocked(repository.replaceShortAnswerKeys).mockResolvedValue([
      {
        id: '44444444-4444-4444-8444-444444444444',
        questionId: shortQuestionRow.id,
        matchMode: 'exact',
        answerNorm: 'paris',
        answerText: 'ParIs',
      },
    ]);
    vi.mocked(repository.listAuthoringTranslationsForQuestionIds).mockResolvedValue([
      {
        questionId: shortQuestionRow.id,
        locale: 'uz',
        prompt: 'Capital?',
        explanation: null,
      },
    ]);
    vi.mocked(repository.listOptionsForQuestionIds).mockResolvedValue([]);
    vi.mocked(repository.listOptionTranslationsForOptionIds).mockResolvedValue([]);
    vi.mocked(repository.listShortAnswerKeysForQuestionIds).mockResolvedValue([
      {
        id: '44444444-4444-4444-8444-444444444444',
        questionId: shortQuestionRow.id,
        matchMode: 'exact',
        answerNorm: 'paris',
        answerText: 'ParIs',
      },
    ]);

    const result = await service.patchQuestion('teacher_1', shortQuestionRow.id, {
      shortAnswerKeys: [{ matchMode: 'exact', key: submittedKey }],
    });

    expect(result.shortAnswerKeys[0]?.key).toBe(submittedKey);
    expect(result.shortAnswerKeys[0]?.key).not.toBe('paris');
  });

  it('rejects patch option replace with fewer than two options on single_choice', async () => {
    vi.mocked(repository.findQuestionById).mockResolvedValue(questionRow);
    vi.mocked(repository.findBankById).mockResolvedValue(bankRow);

    await expect(
      service.patchQuestion('teacher_1', questionRow.id, {
        options: [
          {
            sortOrder: 0,
            isCorrect: true,
            translations: [{ locale: 'uz', text: 'Only' }],
          },
        ],
      }),
    ).rejects.toMatchObject({ code: ErrorCode.VALIDATION_FAILED });

    expect(repository.replaceQuestionOptions).not.toHaveBeenCalled();
  });

  const testRow = {
    id: '55555555-5555-4555-8555-555555555555',
    authorId: 'teacher_1',
    categoryId: '22222222-2222-4222-8222-222222222222',
    status: 'draft' as const,
    originalLocale: 'uz' as const,
    timeLimitSeconds: 1800,
    questionCount: 20,
    passScorePercent: '70',
    maxAttempts: null,
    shuffleQuestions: true,
    shuffleOptions: true,
    revealAnswers: 'after_submit' as const,
    pointsReward: 10,
    grantsCertificate: false,
    certificateTemplateId: null,
    availableFrom: null,
    availableTo: null,
    accessLevel: 'registered' as const,
    publishedAt: null,
    createdAt: new Date('2026-01-03T00:00:00.000Z'),
    updatedAt: new Date('2026-01-03T00:00:00.000Z'),
    deletedAt: null,
  };

  it('throws POOL_TOO_SMALL on submit when pool is too small', async () => {
    vi.mocked(repository.findTestById).mockResolvedValue(testRow);
    vi.mocked(repository.findTestTranslation).mockResolvedValue({
      testId: testRow.id,
      locale: 'uz',
      title: 'T',
      slug: 't',
      description: null,
      instructions: null,
    });
    vi.mocked(repository.countPoolQuestions).mockResolvedValue(5);

    await expect(service.submitTest('teacher_1', testRow.id)).rejects.toMatchObject({
      code: ErrorCode.POOL_TOO_SMALL,
    });
    expect(repository.submitTestForReview).not.toHaveBeenCalled();
  });

  it('throws MISSING_TRANSLATION on submit without original locale row', async () => {
    vi.mocked(repository.findTestById).mockResolvedValue(testRow);
    vi.mocked(repository.findTestTranslation).mockResolvedValue(undefined);

    await expect(service.submitTest('teacher_1', testRow.id)).rejects.toMatchObject({
      code: ErrorCode.MISSING_TRANSLATION,
    });
  });

  describe('publishTest / rejectTest — concurrency gate', () => {
    const inReviewTestRow = { ...testRow, status: 'in_review' as const };

    it('publishTest throws ALREADY_DECIDED when the repository update matches zero rows (lost race)', async () => {
      vi.mocked(repository.findTestById).mockResolvedValue(inReviewTestRow);
      vi.mocked(repository.findTestTranslation).mockResolvedValue({
        testId: inReviewTestRow.id,
        locale: 'uz',
        title: 'T',
        slug: 't',
        description: null,
        instructions: null,
      });
      vi.mocked(repository.countPoolQuestions).mockResolvedValue(inReviewTestRow.questionCount);
      vi.mocked(repository.publishTest).mockResolvedValue(undefined);

      await expect(service.publishTest('mod-1', inReviewTestRow.id)).rejects.toMatchObject({
        code: ErrorCode.ALREADY_DECIDED,
      });
    });

    it('rejectTest throws ALREADY_DECIDED when the repository update matches zero rows (lost race)', async () => {
      vi.mocked(repository.findTestById).mockResolvedValue(inReviewTestRow);
      vi.mocked(repository.rejectTest).mockResolvedValue(undefined);

      await expect(service.rejectTest('mod-1', inReviewTestRow.id)).rejects.toMatchObject({
        code: ErrorCode.ALREADY_DECIDED,
      });
    });

    // MAJOR-2 fix (2026-08-29): mirrors the equivalent content.service.test.ts fix — no
    // separate `status !== 'in_review'` pre-check any more, so a `draft` test publish
    // attempt also lands on the atomic gate's `409 ALREADY_DECIDED`, the one outcome for
    // "not currently in_review", not a second `400 INVALID_TRANSITION`.
    it('rejectTest throws ALREADY_DECIDED (not a separate INVALID_TRANSITION) when status is not in_review', async () => {
      vi.mocked(repository.findTestById).mockResolvedValue(testRow);
      vi.mocked(repository.rejectTest).mockResolvedValue(undefined);

      await expect(service.rejectTest('mod-1', testRow.id)).rejects.toMatchObject({
        code: ErrorCode.ALREADY_DECIDED,
      });
      expect(repository.rejectTest).toHaveBeenCalledWith(testRow.id, undefined);
    });

    // MAJOR fix (round 3, pool self-deadlock): `publishTest`/`rejectTest` take an
    // `executor` for `ModerationService#decide()`'s open transaction — every read beneath
    // them (`findTestById`, `assertTestReadyForReview`'s `findTestTranslation` and
    // `countPoolQuestions`, `listTestTranslations`) must carry it down rather than
    // falling back to `this.dbClient.db` (the pool) while that transaction is still open.
    // Mutation-proof: reverting any one call below to drop its `TX` arg fails this test.
    // `findLatestReview` is deliberately NOT among these reads (Opus review, 2026-08-30,
    // P7-T18 post-merge fix) — see `publishTest`'s own doc comment: its return value is
    // never observed, so the method now passes `latestReview: null` straight through
    // instead of running an unobserved, semantically-wrong-anyway `moderation_reviews`
    // scan under the row lock.
    it('publishTest threads the caller-supplied executor into every read, not the pool', async () => {
      vi.mocked(repository.findTestById).mockResolvedValue(inReviewTestRow);
      vi.mocked(repository.findTestTranslation).mockResolvedValue({
        testId: inReviewTestRow.id,
        locale: 'uz',
        title: 'T',
        slug: 't',
        description: null,
        instructions: null,
      });
      vi.mocked(repository.countPoolQuestions).mockResolvedValue(inReviewTestRow.questionCount);
      vi.mocked(repository.publishTest).mockResolvedValue({
        ...inReviewTestRow,
        status: 'published',
      });
      vi.mocked(repository.listTestTranslations).mockResolvedValue([]);

      await service.publishTest('mod-1', inReviewTestRow.id, TX);

      expect(repository.findTestById).toHaveBeenCalledWith(inReviewTestRow.id, TX);
      expect(repository.findTestTranslation).toHaveBeenCalledWith(
        inReviewTestRow.id,
        inReviewTestRow.originalLocale,
        TX,
      );
      expect(repository.countPoolQuestions).toHaveBeenCalledWith(inReviewTestRow.id, TX);
      expect(repository.publishTest).toHaveBeenCalledWith(inReviewTestRow.id, expect.any(Date), TX);
      expect(repository.listTestTranslations).toHaveBeenCalledWith(inReviewTestRow.id, TX);
      expect(repository.findLatestReview).not.toHaveBeenCalled();
    });

    it('rejectTest threads the caller-supplied executor into every read, not the pool', async () => {
      vi.mocked(repository.findTestById).mockResolvedValue(inReviewTestRow);
      vi.mocked(repository.rejectTest).mockResolvedValue({
        ...inReviewTestRow,
        status: 'rejected',
      });
      vi.mocked(repository.listTestTranslations).mockResolvedValue([]);

      await service.rejectTest('mod-1', inReviewTestRow.id, TX);

      expect(repository.findTestById).toHaveBeenCalledWith(inReviewTestRow.id, TX);
      expect(repository.rejectTest).toHaveBeenCalledWith(inReviewTestRow.id, TX);
      expect(repository.listTestTranslations).toHaveBeenCalledWith(inReviewTestRow.id, TX);
      // Same "never observed, would have been the wrong review anyway" reasoning as
      // `publishTest` above.
      expect(repository.findLatestReview).not.toHaveBeenCalled();
    });
  });

  describe('replaceTestPool — latestReview (P7-T16)', () => {
    beforeEach(() => {
      vi.mocked(repository.findTestById).mockResolvedValue(testRow);
      vi.mocked(repository.filterQuestionIdsOwnedByUser).mockResolvedValue(new Set());
      vi.mocked(repository.replaceTestPool).mockResolvedValue(undefined);
      vi.mocked(repository.listPoolEntries).mockResolvedValue([]);
      vi.mocked(repository.listTestTranslations).mockResolvedValue([]);
    });

    it('surfaces null when findLatestReview resolves undefined (never decided)', async () => {
      vi.mocked(repository.findLatestReview).mockResolvedValue(undefined);

      const result = await service.replaceTestPool('teacher_1', testRow.id, { questionIds: [] });

      expect(result.latestReview).toBeNull();
    });

    it('surfaces the latest moderation_reviews decision as latestReview', async () => {
      vi.mocked(repository.findLatestReview).mockResolvedValue({
        decision: 'rejected',
        reason: 'Needs a primary source',
        createdAt: new Date('2026-08-29T00:00:00.000Z'),
      });

      const result = await service.replaceTestPool('teacher_1', testRow.id, { questionIds: [] });

      expect(result.latestReview).toEqual({
        decision: 'rejected',
        reason: 'Needs a primary source',
        createdAt: '2026-08-29T00:00:00.000Z',
      });
    });
  });

  /**
   * P7-T18 scope amendment (owner ruling, 2026-08-30) — `GET /tests`'s list rows also
   * carry `latestReview`, read with ONE batched `findLatestReviewsForTestIds` query for
   * the whole page, not a per-row `findLatestReview` call. Two DIFFERENT tests with two
   * DIFFERENT reviews: mutation-proof against (a) reverting to a per-row lookup — this
   * test's own assertion on `findLatestReviewsForTestIds` having been called once, with
   * BOTH ids, fails if that method is not what supplies the data — and (b) a broken
   * per-target grouping that hands every row the SAME entry (e.g. "just take the map's
   * first value") — testRowB's `approved` review would then wrongly show up on testRowA's
   * row, and vice versa.
   */
  describe('listTests — latestReview (P7-T18)', () => {
    const testRowB = { ...testRow, id: '66666666-6666-4666-8666-666666666666' };

    it('maps each row to its own latest review, not another test or a shared default', async () => {
      vi.mocked(repository.listTestsPaginated).mockResolvedValue([testRow, testRowB]);
      vi.mocked(repository.listTestTranslationsForTestIds).mockResolvedValue([]);
      vi.mocked(repository.findLatestReviewsForTestIds).mockResolvedValue(
        new Map([
          [
            testRow.id,
            {
              decision: 'rejected',
              reason: 'Test A: needs a harder question',
              createdAt: new Date('2026-08-29T00:00:00.000Z'),
            },
          ],
          [
            testRowB.id,
            { decision: 'approved', reason: null, createdAt: new Date('2026-08-30T00:00:00.000Z') },
          ],
        ]),
      );

      const page = await service.listTests('teacher_1', { limit: 2 });

      expect(repository.findLatestReviewsForTestIds).toHaveBeenCalledTimes(1);
      expect(repository.findLatestReviewsForTestIds).toHaveBeenCalledWith([
        testRow.id,
        testRowB.id,
      ]);

      const rowA = page.data.find((item) => item.id === testRow.id);
      const rowB = page.data.find((item) => item.id === testRowB.id);
      expect(rowA?.latestReview).toEqual({
        decision: 'rejected',
        reason: 'Test A: needs a harder question',
        createdAt: '2026-08-29T00:00:00.000Z',
      });
      expect(rowB?.latestReview).toEqual({
        decision: 'approved',
        reason: null,
        createdAt: '2026-08-30T00:00:00.000Z',
      });
    });

    it('surfaces null for a row absent from the batched map (never decided)', async () => {
      vi.mocked(repository.listTestsPaginated).mockResolvedValue([testRow]);
      vi.mocked(repository.listTestTranslationsForTestIds).mockResolvedValue([]);
      vi.mocked(repository.findLatestReviewsForTestIds).mockResolvedValue(new Map());

      const page = await service.listTests('teacher_1', { limit: 2 });

      expect(page.data[0]?.latestReview).toBeNull();
    });
  });
});
