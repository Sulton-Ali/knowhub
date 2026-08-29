import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  numeric,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import { auth_user } from './auth.schema';
import { questions, tests } from './assessment.schema';
import { attemptStatusEnum, localeCodeEnum } from './enums';

/** See docs/04-DATA-MODEL.md § 7 — Attempts. */
export const test_attempts = pgTable(
  'test_attempts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    testId: uuid('test_id')
      .notNull()
      .references(() => tests.id, { onDelete: 'restrict' }),
    userId: text('user_id')
      .notNull()
      .references(() => auth_user.id, { onDelete: 'cascade' }),
    attemptNo: integer('attempt_no').notNull(),
    status: attemptStatusEnum('status').notNull().default('in_progress'),
    locale: localeCodeEnum('locale').notNull(),

    startedAt: timestamp('started_at', { withTimezone: true }).defaultNow().notNull(),
    deadlineAt: timestamp('deadline_at', { withTimezone: true }),
    submittedAt: timestamp('submitted_at', { withTimezone: true }),
    gradedAt: timestamp('graded_at', { withTimezone: true }),

    pointsPossible: integer('points_possible').notNull(),
    pointsAwarded: integer('points_awarded'),
    scorePercent: numeric('score_percent', { precision: 5, scale: 2 }),
    passed: boolean('passed'),

    ipHash: text('ip_hash'),
    userAgentHash: text('user_agent_hash'),
  },
  (table) => [
    unique().on(table.testId, table.userId, table.attemptNo),
    check(
      'deadline_after_start',
      sql`${table.deadlineAt} IS NULL OR ${table.deadlineAt} > ${table.startedAt}`,
    ),
    check(
      'graded_has_score',
      sql`${table.status} NOT IN ('submitted'::attempt_status, 'expired'::attempt_status) OR (${table.scorePercent} IS NOT NULL AND ${table.passed} IS NOT NULL)`,
    ),
    // A user may hold at most ONE in-progress attempt per test. Enforced by the database,
    // not by a service-layer check that races under concurrent requests.
    uniqueIndex('one_active_attempt_per_test')
      .on(table.testId, table.userId)
      .where(sql`${table.status} = 'in_progress'`),
    index('attempts_sweep')
      .on(table.deadlineAt)
      .where(sql`${table.status} = 'in_progress'`),
    // rebuildForUser (scoring) filters on user_id alone; no existing index has it
    // leading (one_active_attempt_per_test is (test_id, user_id)).
    index('test_attempts_user_id').on(table.userId),
  ],
);

export const attempt_questions = pgTable(
  'attempt_questions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    attemptId: uuid('attempt_id')
      .notNull()
      .references(() => test_attempts.id, { onDelete: 'cascade' }),
    questionId: uuid('question_id')
      .notNull()
      .references(() => questions.id, { onDelete: 'restrict' }),
    sortOrder: integer('sort_order').notNull(),
    pointsPossible: integer('points_possible').notNull(),
    // Resolved for the attempt's own locale and frozen at start (docs/04-DATA-MODEL.md
    // § 7) — a teacher editing question_translations mid-attempt must not change what the
    // student was asked. Reads of the frozen paper must use this column, never join
    // question_translations live.
    prompt: text('prompt').notNull(),
    // Was `prompt` resolved from the attempt's own locale, or a fallback locale because
    // question_translations had no row for it (docs/05-API.md response-conventions rule
    // 4 — `translationFallback`)? Frozen alongside `prompt` for the same reason: recomputing
    // it at resume would mean re-reading question_translations, the exact live table this
    // freeze exists to stop reading. Per-question, not per-attempt, because each question in
    // a paper can fall back independently of the others. `attempt_questions` has no
    // production writer yet (T4 is unbuilt), so NOT NULL is safe here; the default is a
    // safety net, not a claim that "no fallback" is the correct value for any real row.
    translationFallback: boolean('translation_fallback').notNull().default(false),
    // ⚠ SUPERSEDED for grading by attempt_question_options — do not read this for scoring
    optionOrder: uuid('option_order')
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
  },
  (table) => [unique().on(table.attemptId, table.questionId)],
);

export const attempt_answers = pgTable(
  'attempt_answers',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    attemptId: uuid('attempt_id')
      .notNull()
      .references(() => test_attempts.id, { onDelete: 'cascade' }),
    attemptQuestionId: uuid('attempt_question_id')
      .notNull()
      .references(() => attempt_questions.id, { onDelete: 'cascade' }),
    selectedOptionIds: uuid('selected_option_ids')
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
    textAnswer: text('text_answer'),
    isCorrect: boolean('is_correct'),
    pointsAwarded: integer('points_awarded'),
    answeredAt: timestamp('answered_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [unique().on(table.attemptQuestionId)],
);

/**
 * Frozen AS SHOWN / AS SCORED — supersedes `attempt_questions.option_order` for grading.
 * See docs/04-DATA-MODEL.md § 7 for why `option_order` alone is not enough:
 * `replaceQuestionOptions` deletes and reinserts `question_options` on every edit,
 * regenerating each option's id, so a teacher editing a question mid-attempt would
 * otherwise silently invalidate every running attempt's answers for it.
 *
 * `optionId` is deliberately NOT a foreign key to `question_options.id` — see the doc for
 * why both `ON DELETE CASCADE` and `ON DELETE RESTRICT` would be wrong here.
 */
export const attempt_question_options = pgTable(
  'attempt_question_options',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    attemptQuestionId: uuid('attempt_question_id')
      .notNull()
      .references(() => attempt_questions.id, { onDelete: 'cascade' }),
    optionId: uuid('option_id').notNull(),
    sortOrder: integer('sort_order').notNull(),
    text: text('text').notNull(),
    isCorrect: boolean('is_correct').notNull(), // ⚠ NEVER serialise before submit
  },
  (table) => [unique().on(table.attemptQuestionId, table.optionId)],
);

/**
 * Frozen short-answer key(s) — same exposure as `attempt_question_options`, because
 * `replaceShortAnswerKeys` follows the identical delete-and-reinsert pattern. `answerNorm`
 * is copied verbatim from `short_answer_keys.answer_norm` at attempt start, not
 * recomputed — it does not need `kh_unaccent()` itself.
 *
 * `answerText` is copied verbatim alongside it, for the post-submit review display
 * (docs/04-DATA-MODEL.md § 6 — `short_answer_keys.answer_text`). It is not a marking
 * secret — marking only ever reads `answerNorm` — but for a short-answer question it IS
 * the entire correct-answer content, not a label next to a hidden correctness flag the
 * way `attempt_question_options.text` is. Code serving an in-progress attempt must never
 * select it, same as `answerNorm`.
 */
export const attempt_question_answer_keys = pgTable(
  'attempt_question_answer_keys',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    attemptQuestionId: uuid('attempt_question_id')
      .notNull()
      .references(() => attempt_questions.id, { onDelete: 'cascade' }),
    matchMode: text('match_mode').notNull(),
    answerNorm: text('answer_norm').notNull(),
    answerText: text('answer_text').notNull(),
  },
  (table) => [
    check('valid_mode', sql`${table.matchMode} IN ('exact', 'contains', 'regex')`),
    // Grading reads by attempt_question_id, and it is also the ON DELETE CASCADE child
    // column from attempt_questions — Postgres does not index FK child columns on its own.
    index('attempt_question_answer_keys_attempt_question_id').on(table.attemptQuestionId),
  ],
);
