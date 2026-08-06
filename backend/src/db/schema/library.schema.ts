import { sql } from 'drizzle-orm';
import {
  boolean,
  index,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import { auth_user } from './auth.schema';
import { contentStatusEnum, libraryItemTypeEnum, localeCodeEnum } from './enums';
import { categories } from './taxonomy.schema';

/** See docs/04-DATA-MODEL.md § 5 — Library. */
export const library_items = pgTable(
  'library_items',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    submittedBy: text('submitted_by')
      .notNull()
      .references(() => auth_user.id, { onDelete: 'restrict' }),
    categoryId: uuid('category_id')
      .notNull()
      .references(() => categories.id, { onDelete: 'restrict' }),
    itemType: libraryItemTypeEnum('item_type').notNull(),
    url: text('url').notNull(),
    urlHash: text('url_hash').notNull(),
    sourceName: text('source_name'),
    authorName: text('author_name'),
    publishedYear: smallint('published_year'),
    contentLocale: localeCodeEnum('content_locale'),
    status: contentStatusEnum('status').notNull().default('in_review'),
    lastCheckedAt: timestamp('last_checked_at', { withTimezone: true }),
    isReachable: boolean('is_reachable'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => [
    uniqueIndex('library_url_unique')
      .on(table.urlHash)
      .where(sql`${table.deletedAt} IS NULL`),
  ],
);

export const library_item_translations = pgTable(
  'library_item_translations',
  {
    libraryItemId: uuid('library_item_id')
      .notNull()
      .references(() => library_items.id, { onDelete: 'cascade' }),
    locale: localeCodeEnum('locale').notNull(),
    title: text('title').notNull(),
    description: text('description').notNull(),
    titleNorm: text('title_norm').generatedAlwaysAs(
      sql`lower(kh_unaccent(${sql.identifier('title')}))`,
    ),
  },
  (table) => [
    primaryKey({ columns: [table.libraryItemId, table.locale] }),
    index('library_tr_trgm').using('gin', sql`${table.titleNorm} gin_trgm_ops`),
  ],
);
