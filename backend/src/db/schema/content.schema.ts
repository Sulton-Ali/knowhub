import { sql } from 'drizzle-orm';
import {
  bigint,
  char,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import { auth_user } from './auth.schema';
import {
  accessLevelEnum,
  contentStatusEnum,
  contentTypeEnum,
  localeCodeEnum,
  videoProviderEnum,
} from './enums';
import { media_assets } from './media.schema';
import { categories, tags } from './taxonomy.schema';

/** See docs/04-DATA-MODEL.md § 4 — Content. */
export const content_items = pgTable(
  'content_items',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    type: contentTypeEnum('type').notNull(),
    authorId: text('author_id')
      .notNull()
      .references(() => auth_user.id, { onDelete: 'restrict' }),
    categoryId: uuid('category_id')
      .notNull()
      .references(() => categories.id, { onDelete: 'restrict' }),
    status: contentStatusEnum('status').notNull().default('draft'),
    originalLocale: localeCodeEnum('original_locale').notNull(),
    coverMediaId: uuid('cover_media_id').references(() => media_assets.id, {
      onDelete: 'set null',
    }),
    videoProvider: videoProviderEnum('video_provider'),
    videoUrl: text('video_url'),
    videoId: text('video_id'),
    videoDurationSeconds: integer('video_duration_seconds'),
    accessLevel: accessLevelEnum('access_level').notNull().default('public'),
    priceMinor: integer('price_minor'),
    currency: char('currency', { length: 3 }),
    readingTimeMinutes: integer('reading_time_minutes'),
    viewCount: bigint('view_count', { mode: 'number' }).notNull().default(0),
    bookmarkCount: integer('bookmark_count').notNull().default(0),
    publishedAt: timestamp('published_at', { withTimezone: true }),
    scheduledAt: timestamp('scheduled_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => [
    check(
      'video_fields_present',
      sql`${table.type} <> 'video'::content_type OR (${table.videoProvider} IS NOT NULL AND (${table.videoProvider} = 'self_hosted'::video_provider OR ${table.videoUrl} IS NOT NULL))`,
    ),
    check(
      'published_has_date',
      sql`${table.status} <> 'published'::content_status OR ${table.publishedAt} IS NOT NULL`,
    ),
    check(
      'paid_has_price',
      sql`${table.accessLevel} <> 'paid'::access_level OR (${table.priceMinor} IS NOT NULL AND ${table.currency} IS NOT NULL)`,
    ),
    index('content_items_feed').on(table.status, table.publishedAt.desc()),
  ],
);

export const content_translations = pgTable(
  'content_translations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    contentId: uuid('content_id')
      .notNull()
      .references(() => content_items.id, { onDelete: 'cascade' }),
    locale: localeCodeEnum('locale').notNull(),
    title: text('title').notNull(),
    slug: text('slug').notNull(),
    summary: text('summary'),
    bodyJson: jsonb('body_json'),
    bodyHtml: text('body_html'),
    bodyText: text('body_text'),
    titleNorm: text('title_norm').generatedAlwaysAs(
      sql`lower(kh_unaccent(${sql.identifier('title')}))`,
    ),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    unique().on(table.contentId, table.locale),
    unique().on(table.locale, table.slug),
    index('content_tr_trgm').using('gin', sql`${table.titleNorm} gin_trgm_ops`),
  ],
);

export const content_tags = pgTable(
  'content_tags',
  {
    contentId: uuid('content_id')
      .notNull()
      .references(() => content_items.id, { onDelete: 'cascade' }),
    tagId: uuid('tag_id')
      .notNull()
      .references(() => tags.id, { onDelete: 'cascade' }),
  },
  (table) => [primaryKey({ columns: [table.contentId, table.tagId] })],
);

export const content_media = pgTable(
  'content_media',
  {
    contentId: uuid('content_id')
      .notNull()
      .references(() => content_items.id, { onDelete: 'cascade' }),
    mediaId: uuid('media_id')
      .notNull()
      .references(() => media_assets.id, { onDelete: 'restrict' }),
    sortOrder: integer('sort_order').notNull().default(0),
    caption: jsonb('caption')
      .notNull()
      .default(sql`'{}'::jsonb`),
  },
  (table) => [primaryKey({ columns: [table.contentId, table.mediaId] })],
);

export const content_revisions = pgTable(
  'content_revisions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    contentId: uuid('content_id')
      .notNull()
      .references(() => content_items.id, { onDelete: 'cascade' }),
    revisionNo: integer('revision_no').notNull(),
    snapshot: jsonb('snapshot').notNull(),
    status: contentStatusEnum('status').notNull(),
    createdBy: text('created_by')
      .notNull()
      .references(() => auth_user.id),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique().on(table.contentId, table.revisionNo),
    // At most one `in_review` revision per content item (CRITICAL fix, 2026-08-30 Opus
    // review round 2). `ContentRepository#stagePublishedEdit` already serializes every
    // staging call for the SAME content_id through a `content_items` row lock, so this
    // index should never actually be hit under normal operation — it is the DB-level
    // belt-and-braces backstop for that application-level lock, not the primary defense.
    // Ordered AFTER `0023_backfill_stale_pending_content_revisions` in the migration
    // journal — see that file's own header for why the index cannot build until stale
    // pre-branch `in_review` rows are cleaned up first.
    uniqueIndex('content_revisions_one_pending_idx')
      .on(table.contentId)
      .where(sql`${table.status} = 'in_review'`),
  ],
);
