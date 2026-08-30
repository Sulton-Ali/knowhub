import { z } from 'zod';

import { accessLevelSchema, contentLatestReviewSchema, contentStatusSchema } from './content.js';
import { cursorPaginationMetaSchema } from './cursor-pagination.js';
import { localeCodeSchema } from './locale.js';

/**
 * Assessment authoring shapes (docs/05-API.md § Assessment — authoring;
 * docs/04-DATA-MODEL.md § 6 — Assessment).
 *
 * Authoring-only in Phase 4 T1 — attempt/start shapes live in a later task.
 * Nested `translations` arrays on create/PATCH (owner decision 2026-08-06, Option A).
 */

export const QUESTION_TYPES = [
  'single_choice',
  'multi_choice',
  'true_false',
  'short_answer',
] as const;
export const questionTypeSchema = z.enum(QUESTION_TYPES);
export type QuestionType = z.infer<typeof questionTypeSchema>;

export const DIFFICULTIES = ['easy', 'medium', 'hard'] as const;
export const difficultySchema = z.enum(DIFFICULTIES);
export type Difficulty = z.infer<typeof difficultySchema>;

export const ANSWER_REVEALS = ['never', 'after_submit', 'after_test_closes'] as const;
export const answerRevealSchema = z.enum(ANSWER_REVEALS);
export type AnswerReveal = z.infer<typeof answerRevealSchema>;

export const MATCH_MODES = ['exact', 'contains', 'regex'] as const;
export const matchModeSchema = z.enum(MATCH_MODES);
export type MatchMode = z.infer<typeof matchModeSchema>;

/**
 * Per-row import validation codes — not HTTP `ErrorCode` entries (owner decision
 * 2026-08-06). Clients map these for spreadsheet error UI only.
 */
export const IMPORT_ROW_ERROR_CODES = [
  'MISSING_TYPE',
  'INVALID_TYPE',
  'MISSING_PROMPT',
  'NO_CORRECT_OPTION',
  'TOO_MANY_CORRECT',
  'MISSING_OPTIONS',
  'INVALID_SHORT_ANSWER',
  'INVALID_MATCH_MODE',
  'INVALID_DIFFICULTY',
  'INVALID_POINTS',
  'INVALID_LOCALE',
  'INSERT_FAILED',
] as const;
export const importRowErrorCodeSchema = z.enum(IMPORT_ROW_ERROR_CODES);
export type ImportRowErrorCode = z.infer<typeof importRowErrorCodeSchema>;

/** Column headers for `GET /question-banks/{id}/import/template` (docs + client tooling). */
export const QUESTION_IMPORT_TEMPLATE_COLUMNS = [
  'type',
  'difficulty',
  'points',
  'locale',
  'prompt',
  'explanation',
  'option_a',
  'option_b',
  'option_c',
  'option_d',
  'correct',
  'short_answer',
  'match_mode',
] as const;
export type QuestionImportTemplateColumn = (typeof QUESTION_IMPORT_TEMPLATE_COLUMNS)[number];

// ——— Question banks ———

export const createQuestionBankRequestSchema = z.strictObject({
  categoryId: z.uuid(),
  name: z.string().min(1),
});
export type CreateQuestionBankRequest = z.infer<typeof createQuestionBankRequestSchema>;

export const questionBankSchema = z.object({
  id: z.uuid(),
  ownerId: z.string(),
  categoryId: z.uuid(),
  name: z.string(),
  createdAt: z.iso.datetime(),
});
export type QuestionBank = z.infer<typeof questionBankSchema>;

export const questionBanksListQuerySchema = z.object({
  limit: z.coerce.number().int().optional(),
  cursor: z.string().optional(),
});
export type QuestionBanksListQuery = z.infer<typeof questionBanksListQuerySchema>;

export const questionBanksListResponseSchema = z.object({
  data: z.array(questionBankSchema),
  meta: cursorPaginationMetaSchema,
});
export type QuestionBanksListResponse = z.infer<typeof questionBanksListResponseSchema>;

// ——— Questions (nested translations + options/keys on create) ———

export const questionTranslationInputSchema = z.strictObject({
  locale: localeCodeSchema,
  prompt: z.string().min(1),
  explanation: z.string().min(1).optional(),
});
export type QuestionTranslationInput = z.infer<typeof questionTranslationInputSchema>;

// TODO(contracts): consider `questionAuthoring*InputSchema` names for symmetry with response schemas.

export const questionOptionTranslationInputSchema = z.strictObject({
  locale: localeCodeSchema,
  text: z.string().min(1),
});
export type QuestionOptionTranslationInput = z.infer<typeof questionOptionTranslationInputSchema>;

export const questionOptionInputSchema = z.strictObject({
  sortOrder: z.number().int().nonnegative(),
  isCorrect: z.boolean(),
  translations: z.array(questionOptionTranslationInputSchema).min(1),
});
export type QuestionOptionInput = z.infer<typeof questionOptionInputSchema>;

/** Accepted key text; server stores `answer_norm = lower(kh_unaccent(trim(key)))`. */
export const shortAnswerKeyInputSchema = z.strictObject({
  matchMode: matchModeSchema.default('exact'),
  key: z.string().min(1),
});
export type ShortAnswerKeyInput = z.infer<typeof shortAnswerKeyInputSchema>;

const createQuestionSharedFields = {
  difficulty: difficultySchema.default('medium'),
  points: z.number().int().positive().default(1),
  translations: z.array(questionTranslationInputSchema).min(1),
};

export const createQuestionRequestSchema = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('single_choice'),
    ...createQuestionSharedFields,
    options: z.array(questionOptionInputSchema).min(2),
  }),
  z.strictObject({
    type: z.literal('multi_choice'),
    ...createQuestionSharedFields,
    options: z.array(questionOptionInputSchema).min(2),
  }),
  z.strictObject({
    type: z.literal('true_false'),
    ...createQuestionSharedFields,
    options: z.array(questionOptionInputSchema).min(2).max(2),
  }),
  z.strictObject({
    type: z.literal('short_answer'),
    ...createQuestionSharedFields,
    shortAnswerKeys: z.array(shortAnswerKeyInputSchema).min(1),
  }),
]);
export type CreateQuestionRequest = z.infer<typeof createQuestionRequestSchema>;

/**
 * `PATCH /questions/{id}` — top-level fields are optional. Each `translations` entry
 * must include `locale`; only supplied fields for that locale are updated (upsert/patch
 * semantics enforced server-side). When `options` or `shortAnswerKeys` is present, the
 * array replaces the full set for that question (not a merge).
 *
 * Question `type` is create-only (not in this schema). The server rejects patches that
 * send `options` on a stored `short_answer` question or `shortAnswerKeys` on choice types.
 */
export const patchQuestionTranslationSchema = z.strictObject({
  locale: localeCodeSchema,
  prompt: z.string().min(1).optional(),
  explanation: z.string().nullable().optional(),
});

export const patchQuestionRequestSchema = z
  .strictObject({
    difficulty: difficultySchema.optional(),
    points: z.number().int().positive().optional(),
    isActive: z.boolean().optional(),
    translations: z.array(patchQuestionTranslationSchema).optional(),
    options: z.array(questionOptionInputSchema).optional(),
    shortAnswerKeys: z.array(shortAnswerKeyInputSchema).optional(),
  })
  .refine((data) => !(data.options !== undefined && data.shortAnswerKeys !== undefined), {
    path: ['options'],
  });
export type PatchQuestionRequest = z.infer<typeof patchQuestionRequestSchema>;

export const questionAuthoringTranslationSchema = z.object({
  locale: localeCodeSchema,
  prompt: z.string(),
  explanation: z.string().nullable(),
});
export type QuestionAuthoringTranslation = z.infer<typeof questionAuthoringTranslationSchema>;

export const questionAuthoringOptionTranslationSchema = z.object({
  locale: localeCodeSchema,
  text: z.string(),
});
export type QuestionAuthoringOptionTranslation = z.infer<
  typeof questionAuthoringOptionTranslationSchema
>;

export const questionAuthoringOptionSchema = z.object({
  id: z.uuid(),
  sortOrder: z.number().int().nonnegative(),
  isCorrect: z.boolean(),
  translations: z.array(questionAuthoringOptionTranslationSchema),
});
export type QuestionAuthoringOption = z.infer<typeof questionAuthoringOptionSchema>;

/** Response key text matches input `key`; `answer_norm` is server-side only (not exposed). */
export const questionAuthoringShortAnswerKeySchema = z.object({
  id: z.uuid(),
  matchMode: matchModeSchema,
  key: z.string(),
});
export type QuestionAuthoringShortAnswerKey = z.infer<typeof questionAuthoringShortAnswerKeySchema>;

const questionAuthoringCoreFields = {
  id: z.uuid(),
  bankId: z.uuid(),
  authorId: z.string(),
  type: questionTypeSchema,
  difficulty: difficultySchema,
  points: z.number().int().positive(),
  isActive: z.boolean(),
  timesAnswered: z.number().int().nonnegative(),
  timesCorrect: z.number().int().nonnegative(),
  createdAt: z.iso.datetime(),
};

/** Full question for bank owner — includes answer keys (never used for in-progress attempts). */
export const questionAuthoringResponseSchema = z.object({
  ...questionAuthoringCoreFields,
  translations: z.array(questionAuthoringTranslationSchema),
  options: z.array(questionAuthoringOptionSchema),
  shortAnswerKeys: z.array(questionAuthoringShortAnswerKeySchema),
});
export type QuestionAuthoringResponse = z.infer<typeof questionAuthoringResponseSchema>;

/** List row under `GET /question-banks/{id}/questions` — no options or keys. */
export const questionAuthoringListItemSchema = z.object({
  ...questionAuthoringCoreFields,
  translations: z.array(questionAuthoringTranslationSchema),
});
export type QuestionAuthoringListItem = z.infer<typeof questionAuthoringListItemSchema>;

export const bankQuestionsListQuerySchema = z.object({
  limit: z.coerce.number().int().optional(),
  cursor: z.string().optional(),
});
export type BankQuestionsListQuery = z.infer<typeof bankQuestionsListQuerySchema>;

export const bankQuestionsListResponseSchema = z.object({
  data: z.array(questionAuthoringListItemSchema),
  meta: cursorPaginationMetaSchema,
});
export type BankQuestionsListResponse = z.infer<typeof bankQuestionsListResponseSchema>;

// ——— Bulk import report ———

export const importRowErrorSchema = z.strictObject({
  row: z.number().int().positive(),
  code: importRowErrorCodeSchema,
});
export type ImportRowError = z.infer<typeof importRowErrorSchema>;

export const questionBankImportReportSchema = z.strictObject({
  imported: z.number().int().nonnegative(),
  failed: z.number().int().nonnegative(),
  errors: z.array(importRowErrorSchema),
});
export type QuestionBankImportReport = z.infer<typeof questionBankImportReportSchema>;

// ——— Tests ———

export const testTranslationInputSchema = z.strictObject({
  locale: localeCodeSchema,
  title: z.string().min(1),
  slug: z.string().min(1).optional(),
  description: z.string().min(1).optional(),
  instructions: z.string().min(1).optional(),
});
export type TestTranslationInput = z.infer<typeof testTranslationInputSchema>;

const testConfigFields = {
  categoryId: z.uuid(),
  originalLocale: localeCodeSchema,
  accessLevel: accessLevelSchema.default('registered'),
  timeLimitSeconds: z.number().int().min(30).nullable().optional(),
  questionCount: z.number().int().positive(),
  passScorePercent: z.number().positive().max(100).default(60),
  maxAttempts: z.number().int().positive().nullable().optional(),
  shuffleQuestions: z.boolean().default(true),
  shuffleOptions: z.boolean().default(true),
  revealAnswers: answerRevealSchema.default('after_submit'),
  pointsReward: z.number().int().nonnegative().default(10),
  grantsCertificate: z.boolean().default(false),
  certificateTemplateId: z.uuid().optional(),
  availableFrom: z.iso.datetime().nullable().optional(),
  availableTo: z.iso.datetime().nullable().optional(),
  translations: z.array(testTranslationInputSchema).min(1),
};

export const createTestRequestSchema = z
  .strictObject(testConfigFields)
  .refine((data) => data.grantsCertificate === false || data.certificateTemplateId !== undefined, {
    path: ['certificateTemplateId'],
  });
export type CreateTestRequest = z.infer<typeof createTestRequestSchema>;

export const patchTestTranslationSchema = z.strictObject({
  locale: localeCodeSchema,
  title: z.string().min(1).optional(),
  slug: z.string().min(1).optional(),
  description: z.string().nullable().optional(),
  instructions: z.string().nullable().optional(),
});

/**
 * Partial test update. Certificate rule `cert_needs_template` applies to merged row state
 * (existing DB values + patch), not the PATCH body alone — enforced server-side after merge.
 */
export const patchTestRequestSchema = z.strictObject({
  categoryId: z.uuid().optional(),
  accessLevel: accessLevelSchema.optional(),
  timeLimitSeconds: z.number().int().min(30).nullable().optional(),
  questionCount: z.number().int().positive().optional(),
  passScorePercent: z.number().positive().max(100).optional(),
  maxAttempts: z.number().int().positive().nullable().optional(),
  shuffleQuestions: z.boolean().optional(),
  shuffleOptions: z.boolean().optional(),
  revealAnswers: answerRevealSchema.optional(),
  pointsReward: z.number().int().nonnegative().optional(),
  grantsCertificate: z.boolean().optional(),
  certificateTemplateId: z.uuid().nullable().optional(),
  availableFrom: z.iso.datetime().nullable().optional(),
  availableTo: z.iso.datetime().nullable().optional(),
  translations: z.array(patchTestTranslationSchema).optional(),
});
export type PatchTestRequest = z.infer<typeof patchTestRequestSchema>;

export const testAuthoringTranslationSchema = z.object({
  locale: localeCodeSchema,
  title: z.string(),
  slug: z.string(),
  description: z.string().nullable(),
  instructions: z.string().nullable(),
});
export type TestAuthoringTranslation = z.infer<typeof testAuthoringTranslationSchema>;

/**
 * `latestReview` lives here — shared by `testAuthoringItemSchema` AND
 * `testAuthoringDetailResponseSchema` — rather than only on the detail schema (owner
 * ruling, 2026-08-30, P7-T18 scope amendment). `PUT /tests/{id}/questions` (the detail
 * read) reopens a `rejected` test to `draft` as part of its own write, so its response
 * can never show `status: 'rejected'` alongside `latestReview` together; `GET /tests`'s
 * list rows (`testAuthoringItemSchema`) have no such write-coupling, so this is the one
 * read that can show a still-`rejected` row's reason before the teacher's first edit.
 * Same `contentLatestReviewSchema` shape as `contentAuthoringDetailResponseSchema`'s
 * field of the same name (P7-T16) — imported, not redeclared. `null` for a test never
 * yet decided.
 */
const testAuthoringCoreFields = {
  id: z.uuid(),
  authorId: z.string(),
  categoryId: z.uuid(),
  status: contentStatusSchema,
  originalLocale: localeCodeSchema,
  timeLimitSeconds: z.number().int().min(30).nullable(),
  questionCount: z.number().int().positive(),
  passScorePercent: z.number(),
  maxAttempts: z.number().int().positive().nullable(),
  shuffleQuestions: z.boolean(),
  shuffleOptions: z.boolean(),
  revealAnswers: answerRevealSchema,
  pointsReward: z.number().int().nonnegative(),
  grantsCertificate: z.boolean(),
  certificateTemplateId: z.uuid().nullable(),
  availableFrom: z.iso.datetime().nullable(),
  availableTo: z.iso.datetime().nullable(),
  accessLevel: accessLevelSchema,
  publishedAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  latestReview: contentLatestReviewSchema.nullable(),
};

export const testAuthoringItemSchema = z.object({
  ...testAuthoringCoreFields,
  translations: z.array(testAuthoringTranslationSchema),
});
export type TestAuthoringItem = z.infer<typeof testAuthoringItemSchema>;

export const testsListQuerySchema = z.object({
  limit: z.coerce.number().int().optional(),
  cursor: z.string().optional(),
});
export type TestsListQuery = z.infer<typeof testsListQuerySchema>;

export const testsListResponseSchema = z.object({
  data: z.array(testAuthoringItemSchema),
  meta: cursorPaginationMetaSchema,
});
export type TestsListResponse = z.infer<typeof testsListResponseSchema>;

export const testPoolEntrySchema = z.object({
  questionId: z.uuid(),
  sortOrder: z.number().int().nonnegative(),
  pointsOverride: z.number().int().positive().nullable(),
});
export type TestPoolEntry = z.infer<typeof testPoolEntrySchema>;

/**
 * `PUT /tests/{id}/questions` — reused, unchanged, by `GET /moderation/test/{id}`
 * (`moderation-detail.ts`). `latestReview` (see `testAuthoringCoreFields`'s doc comment
 * above, P7-T16 then P7-T18) is inherited from the shared core fields, not redeclared
 * here. Safe to compose here — unlike `library.ts`'s `libraryDetailResponseSchema`, this
 * shape is never served to a public or student caller (teacher + owner, or moderator,
 * only), so there is no published-only base schema this would leak review detail
 * through.
 */
export const testAuthoringDetailResponseSchema = z.object({
  ...testAuthoringCoreFields,
  translations: z.array(testAuthoringTranslationSchema),
  pool: z.array(testPoolEntrySchema),
});
export type TestAuthoringDetailResponse = z.infer<typeof testAuthoringDetailResponseSchema>;

/** `PUT /tests/{id}/questions` — replaces the entire pool. Order follows array index. */
export const replaceTestPoolRequestSchema = z.strictObject({
  questionIds: z.array(z.uuid()),
});
export type ReplaceTestPoolRequest = z.infer<typeof replaceTestPoolRequestSchema>;

/** `POST /tests/{id}/submit` — empty body; moves `draft` → `in_review`. */
export const submitTestRequestSchema = z.strictObject({});
export type SubmitTestRequest = z.infer<typeof submitTestRequestSchema>;

export const submitTestResponseSchema = testAuthoringItemSchema;
export type SubmitTestResponse = z.infer<typeof submitTestResponseSchema>;

/**
 * `GET /tests/{testId}/analytics` (docs/05-API.md § Assessment — authoring). Rates are
 * `null`, never `0`, when their denominator is zero — a test with no graded attempts is
 * normal, not "everyone failed". `correctRatePercent` divides by `timesAnswered`, not
 * `timesPresented` (docs/05-API.md — dividing by presentations would conflate difficulty
 * with time pressure on a timed test).
 */
export const testAnalyticsQuestionItemSchema = z.object({
  questionId: z.uuid(),
  /** A SAMPLE prompt from the most recently started graded attempt that presented this
   * question — not the current live question text (docs/05-API.md). */
  prompt: z.string(),
  timesPresented: z.number().int().nonnegative(),
  timesAnswered: z.number().int().nonnegative(),
  timesCorrect: z.number().int().nonnegative(),
  correctRatePercent: z.number().nullable(),
});
export type TestAnalyticsQuestionItem = z.infer<typeof testAnalyticsQuestionItemSchema>;

export const testAnalyticsResponseSchema = z.object({
  testId: z.uuid(),
  /** Attempts with status `submitted` or `expired` only — never `attemptsTotal`, so the
   * denominator cannot be misread as including `in_progress`/`abandoned` attempts. */
  attemptsGraded: z.number().int().nonnegative(),
  attemptsPassed: z.number().int().nonnegative(),
  passRatePercent: z.number().nullable(),
  averageScorePercent: z.number().nullable(),
  /** Hardest first (`correctRatePercent` ascending, `null` last, `questionId` tiebreak).
   * Not paginated — bounded by the paper's length. */
  questions: z.array(testAnalyticsQuestionItemSchema),
});
export type TestAnalyticsResponse = z.infer<typeof testAnalyticsResponseSchema>;
