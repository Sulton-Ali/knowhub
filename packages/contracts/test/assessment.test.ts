import { describe, expect, it } from 'vitest';

import {
  bankQuestionsListResponseSchema,
  createQuestionBankRequestSchema,
  createQuestionRequestSchema,
  createTestRequestSchema,
  patchQuestionRequestSchema,
  patchTestRequestSchema,
  questionAuthoringResponseSchema,
  questionBankImportReportSchema,
  questionBanksListResponseSchema,
  replaceTestPoolRequestSchema,
  submitTestRequestSchema,
  submitTestResponseSchema,
  testAnalyticsResponseSchema,
  testAuthoringDetailResponseSchema,
  testsListResponseSchema,
} from '../src/index.js';

const bankId = '01927e1a-0000-7000-8000-000000000001';
const categoryId = '01927e1a-0000-7000-8000-000000000002';
const questionId = '01927e1a-0000-7000-8000-000000000003';
const optionId = '01927e1a-0000-7000-8000-000000000004';
const testId = '01927e1a-0000-7000-8000-000000000005';

const singleChoiceCreate = {
  type: 'single_choice' as const,
  translations: [{ locale: 'uz' as const, prompt: 'Savol matni' }],
  options: [
    {
      sortOrder: 0,
      isCorrect: true,
      translations: [{ locale: 'uz' as const, text: 'A' }],
    },
    {
      sortOrder: 1,
      isCorrect: false,
      translations: [{ locale: 'uz' as const, text: 'B' }],
    },
  ],
};

describe('createQuestionBankRequestSchema', () => {
  it('accepts a valid bank payload', () => {
    const parsed = createQuestionBankRequestSchema.safeParse({
      categoryId,
      name: 'Civil law pool',
    });
    expect(parsed.success).toBe(true);
  });

  it('rejects unknown keys', () => {
    const parsed = createQuestionBankRequestSchema.safeParse({
      categoryId,
      name: 'Pool',
      ownerId: 'user-1',
    });
    expect(parsed.success).toBe(false);
  });
});

describe('createQuestionRequestSchema', () => {
  it('accepts a single-choice question with nested translations and options', () => {
    const parsed = createQuestionRequestSchema.safeParse(singleChoiceCreate);
    expect(parsed.success).toBe(true);
    expect(parsed.data?.difficulty).toBe('medium');
    expect(parsed.data?.points).toBe(1);
  });

  it('accepts short_answer with keys and default matchMode', () => {
    const parsed = createQuestionRequestSchema.safeParse({
      type: 'short_answer',
      translations: [{ locale: 'ru', prompt: 'Ответ?' }],
      shortAnswerKeys: [{ key: '42' }],
    });
    expect(parsed.success).toBe(true);
    expect(parsed.data?.type).toBe('short_answer');
    if (parsed.data?.type === 'short_answer') {
      expect(parsed.data.shortAnswerKeys[0]?.matchMode).toBe('exact');
    }
  });

  it('rejects choice types without options', () => {
    const parsed = createQuestionRequestSchema.safeParse({
      type: 'multi_choice',
      translations: [{ locale: 'en', prompt: 'Pick many' }],
    });
    expect(parsed.success).toBe(false);
  });

  it('rejects unknown top-level keys', () => {
    const parsed = createQuestionRequestSchema.safeParse({
      ...singleChoiceCreate,
      bankId,
    });
    expect(parsed.success).toBe(false);
  });

  it('rejects short_answer with options', () => {
    const parsed = createQuestionRequestSchema.safeParse({
      type: 'short_answer',
      translations: [{ locale: 'en', prompt: 'Name?' }],
      shortAnswerKeys: [{ key: 'Alice' }],
      options: singleChoiceCreate.options,
    });
    expect(parsed.success).toBe(false);
  });

  it('rejects single_choice with shortAnswerKeys', () => {
    const parsed = createQuestionRequestSchema.safeParse({
      ...singleChoiceCreate,
      shortAnswerKeys: [{ key: 'wrong' }],
    });
    expect(parsed.success).toBe(false);
  });
});

describe('patchQuestionRequestSchema', () => {
  it('accepts partial translation patches keyed by locale', () => {
    const parsed = patchQuestionRequestSchema.safeParse({
      translations: [{ locale: 'uz', prompt: 'Yangilangan savol' }],
    });
    expect(parsed.success).toBe(true);
  });

  it('accepts an empty patch', () => {
    const parsed = patchQuestionRequestSchema.safeParse({});
    expect(parsed.success).toBe(true);
  });

  it('rejects unknown fields', () => {
    const parsed = patchQuestionRequestSchema.safeParse({ type: 'short_answer' });
    expect(parsed.success).toBe(false);
  });

  it('rejects options and shortAnswerKeys in the same patch', () => {
    const parsed = patchQuestionRequestSchema.safeParse({
      options: singleChoiceCreate.options,
      shortAnswerKeys: [{ key: '42' }],
    });
    expect(parsed.success).toBe(false);
  });
});

describe('createTestRequestSchema', () => {
  it('accepts a test with nested translations', () => {
    const parsed = createTestRequestSchema.safeParse({
      categoryId,
      originalLocale: 'uz',
      questionCount: 20,
      translations: [{ locale: 'uz', title: 'Test nomi', slug: 'test-nomi' }],
    });
    expect(parsed.success).toBe(true);
    expect(parsed.data?.passScorePercent).toBe(60);
    expect(parsed.data?.accessLevel).toBe('registered');
  });

  it('requires certificateTemplateId when grantsCertificate is true', () => {
    const parsed = createTestRequestSchema.safeParse({
      categoryId,
      originalLocale: 'uz',
      questionCount: 10,
      grantsCertificate: true,
      translations: [{ locale: 'uz', title: 'Cert test' }],
    });
    expect(parsed.success).toBe(false);
  });

  it('rejects accessLevel paid', () => {
    const parsed = createTestRequestSchema.safeParse({
      categoryId,
      originalLocale: 'uz',
      questionCount: 5,
      accessLevel: 'paid',
      translations: [{ locale: 'uz', title: 'Paid test' }],
    });
    expect(parsed.success).toBe(false);
  });

  it('rejects unknown keys', () => {
    const parsed = createTestRequestSchema.safeParse({
      categoryId,
      originalLocale: 'uz',
      questionCount: 5,
      status: 'draft',
      translations: [{ locale: 'uz', title: 'T' }],
    });
    expect(parsed.success).toBe(false);
  });
});

describe('patchTestRequestSchema', () => {
  it('accepts partial config updates', () => {
    const parsed = patchTestRequestSchema.safeParse({ questionCount: 25 });
    expect(parsed.success).toBe(true);
  });

  it('accepts grantsCertificate true without certificateTemplateId in the patch body', () => {
    const parsed = patchTestRequestSchema.safeParse({ grantsCertificate: true });
    expect(parsed.success).toBe(true);
  });

  it('accepts clearing certificateTemplateId without grantsCertificate in the patch body', () => {
    const parsed = patchTestRequestSchema.safeParse({ certificateTemplateId: null });
    expect(parsed.success).toBe(true);
  });
});

describe('replaceTestPoolRequestSchema', () => {
  it('accepts question id list', () => {
    const parsed = replaceTestPoolRequestSchema.safeParse({
      questionIds: [questionId, '01927e1a-0000-7000-8000-000000000006'],
    });
    expect(parsed.success).toBe(true);
  });

  it('rejects unknown keys', () => {
    const parsed = replaceTestPoolRequestSchema.safeParse({
      questionIds: [questionId],
      sortOrders: [0],
    });
    expect(parsed.success).toBe(false);
  });
});

describe('questionBankImportReportSchema', () => {
  it('parses a per-row import report', () => {
    const parsed = questionBankImportReportSchema.safeParse({
      imported: 47,
      failed: 3,
      errors: [
        { row: 12, code: 'NO_CORRECT_OPTION' },
        { row: 5, code: 'INVALID_LOCALE' },
      ],
    });
    expect(parsed.success).toBe(true);
  });

  it('rejects HTTP error codes masquerading as row codes', () => {
    const parsed = questionBankImportReportSchema.safeParse({
      imported: 0,
      failed: 1,
      errors: [{ row: 2, code: 'POOL_TOO_SMALL' }],
    });
    expect(parsed.success).toBe(false);
  });

  it('rejects unknown report keys', () => {
    const parsed = questionBankImportReportSchema.safeParse({
      imported: 1,
      failed: 0,
      errors: [],
      warnings: [],
    });
    expect(parsed.success).toBe(false);
  });
});

describe('authoring response schemas', () => {
  const questionResponse = {
    id: questionId,
    bankId,
    authorId: 'user_teacher_1',
    type: 'single_choice',
    difficulty: 'medium',
    points: 2,
    isActive: true,
    timesAnswered: 0,
    timesCorrect: 0,
    createdAt: '2026-08-04T10:00:00Z',
    translations: [{ locale: 'uz', prompt: 'Savol', explanation: null }],
    options: [
      {
        id: optionId,
        sortOrder: 0,
        isCorrect: true,
        translations: [{ locale: 'uz', text: 'Ha' }],
      },
    ],
    shortAnswerKeys: [],
  };

  it('parses a full question authoring response with keys', () => {
    const parsed = questionAuthoringResponseSchema.safeParse(questionResponse);
    expect(parsed.success).toBe(true);
  });

  const testItem = {
    id: testId,
    authorId: 'user_teacher_1',
    categoryId,
    status: 'draft',
    originalLocale: 'uz',
    timeLimitSeconds: 1800,
    questionCount: 20,
    passScorePercent: 70,
    maxAttempts: null,
    shuffleQuestions: true,
    shuffleOptions: true,
    revealAnswers: 'after_submit',
    pointsReward: 10,
    grantsCertificate: false,
    certificateTemplateId: null,
    availableFrom: null,
    availableTo: null,
    accessLevel: 'registered',
    publishedAt: null,
    createdAt: '2026-08-04T10:00:00Z',
    updatedAt: '2026-08-04T10:00:00Z',
    // P7-T18 scope amendment (owner ruling, 2026-08-30) — `latestReview` moved onto
    // `testAuthoringCoreFields`, shared by the list item AND the detail response.
    latestReview: null,
    translations: [
      {
        locale: 'uz',
        title: 'Test',
        slug: 'test',
        description: null,
        instructions: null,
      },
    ],
  };

  it('parses list wrappers and test detail with pool', () => {
    expect(
      questionBanksListResponseSchema.safeParse({ data: [], meta: { hasMore: false } }).success,
    ).toBe(true);
    expect(
      bankQuestionsListResponseSchema.safeParse({ data: [], meta: { hasMore: false } }).success,
    ).toBe(true);
    expect(testsListResponseSchema.safeParse({ data: [], meta: { hasMore: false } }).success).toBe(
      true,
    );
    expect(
      testsListResponseSchema.safeParse({ data: [testItem], meta: { hasMore: false } }).success,
    ).toBe(true);
    const detail = testAuthoringDetailResponseSchema.safeParse({
      ...testItem,
      pool: [{ questionId, sortOrder: 0, pointsOverride: null }],
    });
    expect(detail.success).toBe(true);
  });

  it('parses test detail with a non-null latestReview', () => {
    const detail = testAuthoringDetailResponseSchema.safeParse({
      ...testItem,
      status: 'rejected',
      pool: [{ questionId, sortOrder: 0, pointsOverride: null }],
      latestReview: {
        decision: 'rejected',
        reason: 'Pool needs a harder question',
        createdAt: '2026-08-04T10:05:00Z',
      },
    });
    expect(detail.success).toBe(true);
  });

  /**
   * P7-T18 scope amendment positive case — `testsListResponseSchema`'s per-row
   * `latestReview` (not just the detail response's, which T16 already covered above),
   * so a `rejected` list row's reason is a valid, parseable shape on its own.
   */
  it('parses a list row with a non-null latestReview', () => {
    const parsed = testsListResponseSchema.safeParse({
      data: [
        {
          ...testItem,
          status: 'rejected',
          latestReview: {
            decision: 'rejected',
            reason: 'Pool needs a harder question',
            createdAt: '2026-08-04T10:05:00Z',
          },
        },
      ],
      meta: { hasMore: false },
    });
    expect(parsed.success).toBe(true);
  });

  it('accepts empty submit body and returns test item shape', () => {
    expect(submitTestRequestSchema.safeParse({}).success).toBe(true);
    const submitted = submitTestResponseSchema.safeParse({
      ...testItem,
      status: 'in_review',
    });
    expect(submitted.success).toBe(true);
  });
});

describe('testAnalyticsResponseSchema', () => {
  it('parses per-question difficulty analytics with a graded population', () => {
    const parsed = testAnalyticsResponseSchema.safeParse({
      testId,
      attemptsGraded: 42,
      attemptsPassed: 30,
      passRatePercent: 71.43,
      averageScorePercent: 68.2,
      questions: [
        {
          questionId,
          prompt: 'Savol matni',
          timesPresented: 42,
          timesAnswered: 40,
          timesCorrect: 25,
          correctRatePercent: 62.5,
        },
      ],
    });
    expect(parsed.success).toBe(true);
  });

  it('accepts null rates for a test with no graded attempts — never 0', () => {
    const parsed = testAnalyticsResponseSchema.safeParse({
      testId,
      attemptsGraded: 0,
      attemptsPassed: 0,
      passRatePercent: null,
      averageScorePercent: null,
      questions: [],
    });
    expect(parsed.success).toBe(true);
  });

  it('accepts a question presented but never answered', () => {
    const parsed = testAnalyticsResponseSchema.safeParse({
      testId,
      attemptsGraded: 5,
      attemptsPassed: 2,
      passRatePercent: 40,
      averageScorePercent: 55,
      questions: [
        {
          questionId,
          prompt: 'Savol matni',
          timesPresented: 5,
          timesAnswered: 0,
          timesCorrect: 0,
          correctRatePercent: null,
        },
      ],
    });
    expect(parsed.success).toBe(true);
  });
});
