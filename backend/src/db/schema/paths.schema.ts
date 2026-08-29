import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';

import { auth_user } from './auth.schema';
import { tests } from './assessment.schema';
import { content_items } from './content.schema';
import { accessLevelEnum, contentStatusEnum, localeCodeEnum, pathItemTypeEnum } from './enums';
import { media_assets } from './media.schema';
import { categories } from './taxonomy.schema';

/** See docs/04-DATA-MODEL.md § 9 — Learning paths, engagement, moderation. */
export const learning_paths = pgTable('learning_paths', {
  id: uuid('id').primaryKey().defaultRandom(),
  authorId: text('author_id')
    .notNull()
    .references(() => auth_user.id, { onDelete: 'restrict' }),
  categoryId: uuid('category_id')
    .notNull()
    .references(() => categories.id, { onDelete: 'restrict' }),
  status: contentStatusEnum('status').notNull().default('draft'),
  coverMediaId: uuid('cover_media_id').references(() => media_assets.id, {
    onDelete: 'set null',
  }),
  accessLevel: accessLevelEnum('access_level').notNull().default('public'),
  publishedAt: timestamp('published_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
});

export const learning_path_translations = pgTable(
  'learning_path_translations',
  {
    pathId: uuid('path_id')
      .notNull()
      .references(() => learning_paths.id, { onDelete: 'cascade' }),
    locale: localeCodeEnum('locale').notNull(),
    title: text('title').notNull(),
    slug: text('slug').notNull(),
    description: text('description'),
  },
  (table) => [
    primaryKey({ columns: [table.pathId, table.locale] }),
    unique().on(table.locale, table.slug),
  ],
);

export const learning_path_items = pgTable(
  'learning_path_items',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    pathId: uuid('path_id')
      .notNull()
      .references(() => learning_paths.id, { onDelete: 'cascade' }),
    sortOrder: integer('sort_order').notNull(),
    itemType: pathItemTypeEnum('item_type').notNull(),
    contentId: uuid('content_id').references(() => content_items.id, { onDelete: 'cascade' }),
    testId: uuid('test_id').references(() => tests.id, { onDelete: 'cascade' }),
    isRequired: boolean('is_required').notNull().default(true),
  },
  (table) => [
    // Doc DDL (docs/04-DATA-MODEL.md § 9) specifies `UNIQUE (path_id, sort_order) DEFERRABLE
    // INITIALLY DEFERRED` for drag-and-drop reorder batch updates. drizzle-orm 0.45.2 cannot
    // generate DEFERRABLE constraints, and hand-written DDL is forbidden (AGENTS.md hard rule #2).
    // Per owner ruling 2026-08-29, the constraint is IMMEDIATE; item reordering uses full-list
    // replacement (see docs/04-DATA-MODEL.md § 9's "Learning path items — immediate unique, not
    // deferred" note). In-place swap reordering would require an owner-approved hand-DDL exception.
    unique('learning_path_items_path_id_sort_order_unique').on(table.pathId, table.sortOrder),
    check(
      'exactly_one_target',
      sql`(${table.itemType} = 'content'::path_item_type AND ${table.contentId} IS NOT NULL AND ${table.testId} IS NULL) OR (${table.itemType} = 'test'::path_item_type AND ${table.testId} IS NOT NULL AND ${table.contentId} IS NULL)`,
    ),
  ],
);

export const learning_path_completions = pgTable(
  'learning_path_completions',
  {
    userId: text('user_id')
      .notNull()
      .references(() => auth_user.id, { onDelete: 'cascade' }),
    pathItemId: uuid('path_item_id')
      .notNull()
      .references(() => learning_path_items.id, { onDelete: 'cascade' }),
    completedAt: timestamp('completed_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.pathItemId] })],
);
