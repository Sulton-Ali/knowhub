import { sql } from 'drizzle-orm';
import { bigint, check, integer, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

import { auth_user } from './auth.schema';
import { mediaStatusEnum } from './enums';

/** Stub for Phase 1 — full media module is Phase 2. See docs/04-DATA-MODEL.md § 3. */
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
