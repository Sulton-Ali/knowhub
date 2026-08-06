import { sql } from 'drizzle-orm';
import { bigserial, index, pgTable, smallint, text, timestamp, uuid } from 'drizzle-orm/pg-core';

import { localeCodeEnum, searchEntityEnum, searchOpEnum } from './enums';

/**
 * See docs/04-DATA-MODEL.md § 11 — Search outbox.
 *
 * Rows here are inserted **in the same transaction** as the data change they describe.
 * Never move an insert into this table to an `afterCommit` hook or a separate
 * connection — that reintroduces silent index drift (ADR-002).
 */
export const search_outbox = pgTable(
  'search_outbox',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    entity: searchEntityEnum('entity').notNull(),
    entityId: uuid('entity_id').notNull(),
    locale: localeCodeEnum('locale'),
    op: searchOpEnum('op').notNull(),
    attempts: smallint('attempts').notNull().default(0),
    lastError: text('last_error'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('search_outbox_drain').on(table.id),
    index('search_outbox_stuck')
      .on(table.attempts)
      .where(sql`${table.attempts} >= 5`),
  ],
);
