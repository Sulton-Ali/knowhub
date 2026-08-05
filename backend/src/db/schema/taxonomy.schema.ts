import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  integer,
  type AnyPgColumn,
  pgTable,
  primaryKey,
  smallint,
  text,
  uuid,
} from 'drizzle-orm/pg-core';

import { localeCodeEnum } from './enums';

/**
 * Pulled forward from Phase 3 (owner decision, 2026-08-05): content_items.category_id
 * and content_tags require these tables to exist. Schema + seed only here — admin CRUD,
 * the depth-cap service rule and tag usage counters remain Phase 3 work.
 * See docs/04-DATA-MODEL.md § 2.
 */
export const categories = pgTable(
  'categories',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    parentId: uuid('parent_id').references((): AnyPgColumn => categories.id, {
      onDelete: 'restrict',
    }),
    slug: text('slug').notNull().unique(),
    depth: smallint('depth').notNull().default(0),
    sortOrder: integer('sort_order').notNull().default(0),
    icon: text('icon'),
    isActive: boolean('is_active').notNull().default(true),
  },
  (table) => [check('max_depth', sql`${table.depth} <= 2`)],
);

export const category_translations = pgTable(
  'category_translations',
  {
    categoryId: uuid('category_id')
      .notNull()
      .references(() => categories.id, { onDelete: 'cascade' }),
    locale: localeCodeEnum('locale').notNull(),
    name: text('name').notNull(),
    description: text('description'),
  },
  (table) => [primaryKey({ columns: [table.categoryId, table.locale] })],
);

export const tags = pgTable('tags', {
  id: uuid('id').primaryKey().defaultRandom(),
  slug: text('slug').notNull().unique(),
  usageCount: integer('usage_count').notNull().default(0),
});

export const tag_translations = pgTable(
  'tag_translations',
  {
    tagId: uuid('tag_id')
      .notNull()
      .references(() => tags.id, { onDelete: 'cascade' }),
    locale: localeCodeEnum('locale').notNull(),
    name: text('name').notNull(),
  },
  (table) => [primaryKey({ columns: [table.tagId, table.locale] })],
);
