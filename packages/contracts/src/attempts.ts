import { z } from 'zod';

import { questionTypeSchema } from './assessment.js';

/**
 * Attempt shapes — taking a test (docs/05-API.md § Assessment — taking a test;
 * docs/03-ARCHITECTURE.md § ADR-007).
 *
 * `attemptStartResponseSchema` and `attemptResumeResponseSchema` are `z.strictObject`
 * all the way down, including nested questions and options. That is deliberate: an
 * accidental `isCorrect`, `explanation`, or answer key on the wire fails schema
 * parsing here, not just code review (ADR-007). Every other schema in this module
 * follows the house convention (`strictObject` for requests, `object` for responses
 * that may grow additive fields under `/v1`).
 */

/** Upper bound on a `short_answer` submission, in characters (docs/05-API.md § Answer upsert). */
export const TEXT_ANSWER_MAX_LENGTH = 2000;

export const ATTEMPT_STATUSES = ['in_progress', 'submitted', 'expired', 'abandoned'] as const;
export const attemptStatusSchema = z.enum(ATTEMPT_STATUSES);
export type AttemptStatus = z.infer<typeof attemptStatusSchema>;

// ——— Start / resume (no answer keys, ever) ———

export const attemptQuestionOptionSchema = z.strictObject({
  id: z.uuid(),
  text: z.string(),
});
export type AttemptQuestionOption = z.infer<typeof attemptQuestionOptionSchema>;

/**
 * `options` is absent for `short_answer` questions — never an empty array standing in for
 * it. `translationFallback` is per-question (docs/05-API.md response-conventions rule 4):
 * each question's `prompt` is resolved for the attempt's locale independently, so one
 * question in a paper can fall back to another locale while another does not.
 */
export const attemptQuestionSchema = z.strictObject({
  attemptQuestionId: z.uuid(),
  type: questionTypeSchema,
  sortOrder: z.number().int().nonnegative(),
  pointsPossible: z.number().int().positive(),
  prompt: z.string(),
  translationFallback: z.boolean(),
  options: z.array(attemptQuestionOptionSchema).optional(),
});
export type AttemptQuestion = z.infer<typeof attemptQuestionSchema>;

const attemptResponseCoreFields = {
  attemptId: z.uuid(),
  testId: z.uuid(),
  attemptNo: z.number().int().positive(),
  startedAt: z.iso.datetime(),
  deadlineAt: z.iso.datetime().nullable(), // null only for untimed tests
  serverTime: z.iso.datetime(), // for client clock-skew correction — never trust client time
  pointsPossible: z.number().int().positive(),
  questions: z.array(attemptQuestionSchema),
};

export const attemptStartResponseSchema = z.strictObject(attemptResponseCoreFields);
export type AttemptStartResponse = z.infer<typeof attemptStartResponseSchema>;

export const attemptAnswerSchema = z.strictObject({
  attemptQuestionId: z.uuid(),
  selectedOptionIds: z.array(z.uuid()),
  textAnswer: z.string().nullable(),
});
export type AttemptAnswer = z.infer<typeof attemptAnswerSchema>;

/** `GET /attempts/{attemptId}` — resume. Same shape as start, plus recorded answers. */
export const attemptResumeResponseSchema = z.strictObject({
  ...attemptResponseCoreFields,
  answers: z.array(attemptAnswerSchema),
});
export type AttemptResumeResponse = z.infer<typeof attemptResumeResponseSchema>;

// ——— Answer upsert ———

/**
 * `PUT /attempts/{attemptId}/answers/{attemptQuestionId}` — `204` on success.
 *
 * `textAnswer` is bounded at 2000 characters (owner ruling, 2026-08-10 —
 * `docs/05-API.md` § Answer upsert). The bound belongs here, on the request schema, so
 * over-length is a `400 VALIDATION_FAILED` at the controller's `safeParse` — before any
 * normalisation, any short-answer key matching and any database read.
 */
export const putAnswerRequestSchema = z.strictObject({
  selectedOptionIds: z.array(z.uuid()),
  textAnswer: z.string().max(TEXT_ANSWER_MAX_LENGTH).nullable(),
});
export type PutAnswerRequest = z.infer<typeof putAnswerRequestSchema>;

// ——— Submit ———

/**
 * `review[]` is the only place correct answers and explanations are ever returned, and
 * only once `status != 'in_progress'`. `correctAnswer` and `explanation` are omitted
 * when `reveal_answers = 'never'`.
 */
export const attemptReviewItemSchema = z.object({
  attemptQuestionId: z.uuid(),
  prompt: z.string(),
  yourAnswer: z.array(z.string()),
  correctAnswer: z.array(z.string()).optional(),
  isCorrect: z.boolean(),
  pointsAwarded: z.number().int().nonnegative(),
  explanation: z.string().optional(),
});
export type AttemptReviewItem = z.infer<typeof attemptReviewItemSchema>;

export const attemptNewBadgeSchema = z.object({
  slug: z.string(),
  name: z.string(),
});
export type AttemptNewBadge = z.infer<typeof attemptNewBadgeSchema>;

/**
 * `POST /attempts/{attemptId}/submit` — requires `Idempotency-Key`; replay or an
 * already-submitted attempt returns the original `200` body, never `409`.
 *
 * `certificateCode` and `newBadges` are declared but stay unpopulated until certificates
 * and badges land in Phase 6 — do not populate them from this task.
 */
export const attemptSubmitResponseSchema = z.object({
  attemptId: z.uuid(),
  status: attemptStatusSchema,
  scorePercent: z.number().min(0).max(100),
  pointsAwarded: z.number().int().nonnegative(),
  pointsPossible: z.number().int().positive(),
  passed: z.boolean(),
  pointsEarned: z.number().int().nonnegative(),
  certificateCode: z.string().optional(),
  newBadges: z.array(attemptNewBadgeSchema).optional(),
  review: z.array(attemptReviewItemSchema),
});
export type AttemptSubmitResponse = z.infer<typeof attemptSubmitResponseSchema>;

// ——— Analytics ———

export const testAnalyticsQuestionSchema = z.object({
  questionId: z.uuid(),
  timesAnswered: z.number().int().nonnegative(),
  timesCorrect: z.number().int().nonnegative(),
  correctRatePercent: z.number().min(0).max(100),
});
export type TestAnalyticsQuestion = z.infer<typeof testAnalyticsQuestionSchema>;

/** `GET /tests/{id}/analytics` — attempts, pass rate, per-question difficulty. */
export const testAnalyticsResponseSchema = z.object({
  attemptsTotal: z.number().int().nonnegative(),
  attemptsSubmitted: z.number().int().nonnegative(),
  attemptsExpired: z.number().int().nonnegative(),
  passRatePercent: z.number().min(0).max(100),
  averageScorePercent: z.number().min(0).max(100),
  questions: z.array(testAnalyticsQuestionSchema),
});
export type TestAnalyticsResponse = z.infer<typeof testAnalyticsResponseSchema>;
