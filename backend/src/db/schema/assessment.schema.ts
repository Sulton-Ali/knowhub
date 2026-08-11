import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  integer,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';

import { auth_user } from './auth.schema';
import { certificate_templates } from './certificates.schema';
import {
  accessLevelEnum,
  answerRevealEnum,
  contentStatusEnum,
  difficultyEnum,
  localeCodeEnum,
  questionTypeEnum,
} from './enums';
import { categories } from './taxonomy.schema';

/** See docs/04-DATA-MODEL.md § 6 — Assessment. */
export const question_banks = pgTable('question_banks', {
  id: uuid('id').primaryKey().defaultRandom(),
  ownerId: text('owner_id')
    .notNull()
    .references(() => auth_user.id, { onDelete: 'restrict' }),
  categoryId: uuid('category_id')
    .notNull()
    .references(() => categories.id, { onDelete: 'restrict' }),
  name: text('name').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const questions = pgTable(
  'questions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    bankId: uuid('bank_id')
      .notNull()
      .references(() => question_banks.id, { onDelete: 'cascade' }),
    authorId: text('author_id')
      .notNull()
      .references(() => auth_user.id, { onDelete: 'restrict' }),
    type: questionTypeEnum('type').notNull(),
    difficulty: difficultyEnum('difficulty').notNull().default('medium'),
    points: integer('points').notNull().default(1),
    isActive: boolean('is_active').notNull().default(true),
    timesAnswered: integer('times_answered').notNull().default(0),
    timesCorrect: integer('times_correct').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [check('points_positive', sql`${table.points} > 0`)],
);

export const question_translations = pgTable(
  'question_translations',
  {
    questionId: uuid('question_id')
      .notNull()
      .references(() => questions.id, { onDelete: 'cascade' }),
    locale: localeCodeEnum('locale').notNull(),
    prompt: text('prompt').notNull(),
    explanation: text('explanation'),
  },
  (table) => [primaryKey({ columns: [table.questionId, table.locale] })],
);

export const question_options = pgTable('question_options', {
  id: uuid('id').primaryKey().defaultRandom(),
  questionId: uuid('question_id')
    .notNull()
    .references(() => questions.id, { onDelete: 'cascade' }),
  sortOrder: integer('sort_order').notNull(),
  isCorrect: boolean('is_correct').notNull().default(false),
});

export const question_option_translations = pgTable(
  'question_option_translations',
  {
    optionId: uuid('option_id')
      .notNull()
      .references(() => question_options.id, { onDelete: 'cascade' }),
    locale: localeCodeEnum('locale').notNull(),
    text: text('text').notNull(),
  },
  (table) => [primaryKey({ columns: [table.optionId, table.locale] })],
);

export const short_answer_keys = pgTable(
  'short_answer_keys',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    questionId: uuid('question_id')
      .notNull()
      .references(() => questions.id, { onDelete: 'cascade' }),
    matchMode: text('match_mode').notNull().default('exact'),
    answerNorm: text('answer_norm').notNull(),
    // Author-entered display text, trimmed only — never case/accent-folded. Marking must
    // never read this column; it stays answer_norm-only (docs/04-DATA-MODEL.md § 6).
    // Added across 3 migrations (0011 nullable, 0012 backfill from answer_norm, 0013 NOT
    // NULL) because a static column DEFAULT cannot reference answer_norm's own value.
    answerText: text('answer_text').notNull(),
  },
  (table) => [check('valid_mode', sql`${table.matchMode} IN ('exact', 'contains', 'regex')`)],
);

export const tests = pgTable(
  'tests',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    authorId: text('author_id')
      .notNull()
      .references(() => auth_user.id, { onDelete: 'restrict' }),
    categoryId: uuid('category_id')
      .notNull()
      .references(() => categories.id, { onDelete: 'restrict' }),
    status: contentStatusEnum('status').notNull().default('draft'),
    originalLocale: localeCodeEnum('original_locale').notNull(),
    timeLimitSeconds: integer('time_limit_seconds'),
    questionCount: integer('question_count').notNull(),
    passScorePercent: numeric('pass_score_percent', { precision: 5, scale: 2 })
      .notNull()
      .default('60'),
    maxAttempts: integer('max_attempts'),
    shuffleQuestions: boolean('shuffle_questions').notNull().default(true),
    shuffleOptions: boolean('shuffle_options').notNull().default(true),
    revealAnswers: answerRevealEnum('reveal_answers').notNull().default('after_submit'),
    pointsReward: integer('points_reward').notNull().default(10),
    grantsCertificate: boolean('grants_certificate').notNull().default(false),
    certificateTemplateId: uuid('certificate_template_id').references(
      () => certificate_templates.id,
    ),
    availableFrom: timestamp('available_from', { withTimezone: true }),
    availableTo: timestamp('available_to', { withTimezone: true }),
    accessLevel: accessLevelEnum('access_level').notNull().default('registered'),
    publishedAt: timestamp('published_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => [
    check(
      'sane_pass_score',
      sql`${table.passScorePercent} > 0 AND ${table.passScorePercent} <= 100`,
    ),
    check(
      'sane_time_limit',
      sql`${table.timeLimitSeconds} IS NULL OR ${table.timeLimitSeconds} >= 30`,
    ),
    check(
      'sane_window',
      sql`${table.availableTo} IS NULL OR ${table.availableFrom} IS NULL OR ${table.availableTo} > ${table.availableFrom}`,
    ),
    check(
      'cert_needs_template',
      sql`${table.grantsCertificate} = false OR ${table.certificateTemplateId} IS NOT NULL`,
    ),
    check('question_count_positive', sql`${table.questionCount} > 0`),
  ],
);

export const test_translations = pgTable(
  'test_translations',
  {
    testId: uuid('test_id')
      .notNull()
      .references(() => tests.id, { onDelete: 'cascade' }),
    locale: localeCodeEnum('locale').notNull(),
    title: text('title').notNull(),
    slug: text('slug').notNull(),
    description: text('description'),
    instructions: text('instructions'),
  },
  (table) => [
    primaryKey({ columns: [table.testId, table.locale] }),
    unique().on(table.locale, table.slug),
  ],
);

export const test_questions = pgTable(
  'test_questions',
  {
    testId: uuid('test_id')
      .notNull()
      .references(() => tests.id, { onDelete: 'cascade' }),
    questionId: uuid('question_id')
      .notNull()
      .references(() => questions.id, { onDelete: 'restrict' }),
    sortOrder: integer('sort_order').notNull().default(0),
    pointsOverride: integer('points_override'),
  },
  (table) => [
    primaryKey({ columns: [table.testId, table.questionId] }),
    check(
      'points_override_positive',
      sql`${table.pointsOverride} IS NULL OR ${table.pointsOverride} > 0`,
    ),
  ],
);
