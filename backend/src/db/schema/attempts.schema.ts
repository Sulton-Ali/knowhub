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
      sql`${table.status} <> 'submitted'::attempt_status OR (${table.scorePercent} IS NOT NULL AND ${table.passed} IS NOT NULL)`,
    ),
    // A user may hold at most ONE in-progress attempt per test. Enforced by the database,
    // not by a service-layer check that races under concurrent requests.
    uniqueIndex('one_active_attempt_per_test')
      .on(table.testId, table.userId)
      .where(sql`${table.status} = 'in_progress'`),
    index('attempts_sweep')
      .on(table.deadlineAt)
      .where(sql`${table.status} = 'in_progress'`),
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
