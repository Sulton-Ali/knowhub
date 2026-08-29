import { sql } from 'drizzle-orm';
import { index, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

import { auth_user } from './auth.schema';

/**
 * See docs/04-DATA-MODEL.md § 9 — Learning paths, engagement, moderation.
 *
 * `payload` holds IDs and counts, never sentences — the client composes the message from
 * its own translation files, so a user switching locale sees their whole notification
 * history in one language rather than a mixture.
 */
export const notifications = pgTable(
  'notifications',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: text('user_id')
      .notNull()
      .references(() => auth_user.id, { onDelete: 'cascade' }),
    type: text('type').notNull(),
    payload: jsonb('payload')
      .notNull()
      .default(sql`'{}'::jsonb`),
    readAt: timestamp('read_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    // Partial index on the unread subset — the doc's precedent is
    // scoring.schema.ts's leaderboard_entries_global_read (search_outbox_stuck too).
    index('notifications_unread')
      .on(table.userId, table.createdAt.desc())
      .where(sql`${table.readAt} IS NULL`),
  ],
);
