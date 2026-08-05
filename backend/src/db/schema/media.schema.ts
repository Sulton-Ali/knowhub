import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';

import { auth_user } from './auth.schema';
import { mediaStatusEnum } from './enums';

/** See docs/04-DATA-MODEL.md § 3 — Media. */
export const media_assets = pgTable(
  'media_assets',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ownerId: text('owner_id')
      .notNull()
      .references(() => auth_user.id, { onDelete: 'cascade' }),
    objectKey: text('object_key').notNull().unique(),
    mimeType: text('mime_type').notNull(),
    byteSize: bigint('byte_size', { mode: 'number' }).notNull(),
    width: integer('width'),
    height: integer('height'),
    blurhash: text('blurhash'),
    checksum: text('checksum'),
    status: mediaStatusEnum('status').notNull().default('pending'),
    failureReason: text('failure_reason'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [check('size_cap', sql`${table.byteSize} <= 15728640`)],
);

export const media_variants = pgTable(
  'media_variants',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    mediaId: uuid('media_id')
      .notNull()
      .references(() => media_assets.id, { onDelete: 'cascade' }),
    label: text('label').notNull(), // thumb | sm | md | lg
    format: text('format').notNull(), // avif | webp | jpeg
    objectKey: text('object_key').notNull(),
    width: integer('width').notNull(),
    height: integer('height').notNull(),
    byteSize: bigint('byte_size', { mode: 'number' }).notNull(),
  },
  (table) => [unique().on(table.mediaId, table.label, table.format)],
);
