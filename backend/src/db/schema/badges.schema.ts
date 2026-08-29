import {
  boolean,
  check,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

import { auth_user } from './auth.schema';
import { badgeKindEnum, localeCodeEnum } from './enums';
import { media_assets } from './media.schema';

/**
 * See docs/04-DATA-MODEL.md § 8 — Scoring, badges, certificates.
 *
 * Split out of scoring.schema.ts (which carries `point_events`, `user_stats` and
 * `leaderboard_entries`) the same way `certificate_templates`/`certificates` have their
 * own file — badges are a distinct sub-domain of § 8, not the points ledger itself.
 */
export const badges = pgTable(
  'badges',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    slug: text('slug').notNull().unique(),
    kind: badgeKindEnum('kind').notNull().default('automatic'),
    iconMediaId: uuid('icon_media_id').references(() => media_assets.id),
    rule: jsonb('rule'), // e.g. {"type":"tests_passed_in_category","categoryId":"…","count":5}
    pointsReward: integer('points_reward').notNull().default(0),
    isActive: boolean('is_active').notNull().default(true),
  },
  (table) => [
    // Phase 7 badge-admin carry-forward (Phase 6 review): `packages/contracts`'s
    // `createBadgeRequestSchema`/`patchBadgeRequestSchema` already validate
    // `pointsReward` nonnegative, but that guard only covers writes that go through the
    // Zod-validated HTTP layer — this CHECK is the DB-level backstop, same precedent as
    // `max_depth` on `categories` (`taxonomy.schema.ts`). A negative `points_reward`
    // would otherwise 500 `GET /me/badges` for every holder once summed/displayed.
    check('badges_points_reward_nonnegative', sql`${table.pointsReward} >= 0`),
  ],
);

export const badge_translations = pgTable(
  'badge_translations',
  {
    badgeId: uuid('badge_id')
      .notNull()
      .references(() => badges.id, { onDelete: 'cascade' }),
    locale: localeCodeEnum('locale').notNull(),
    name: text('name').notNull(),
    description: text('description').notNull(),
  },
  (table) => [primaryKey({ columns: [table.badgeId, table.locale] })],
);

export const user_badges = pgTable(
  'user_badges',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: text('user_id')
      .notNull()
      .references(() => auth_user.id, { onDelete: 'cascade' }),
    // RESTRICT, not CASCADE: a badge with holders must not be deletable out from under
    // them — retire it via is_active instead.
    badgeId: uuid('badge_id')
      .notNull()
      .references(() => badges.id, { onDelete: 'restrict' }),
    awardedBy: text('awarded_by').references(() => auth_user.id), // NULL for automatic
    reason: text('reason'),
    awardedAt: timestamp('awarded_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [unique().on(table.userId, table.badgeId)],
);
