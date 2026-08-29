import { z } from 'zod';

import { cursorPaginationMetaSchema } from './cursor-pagination.js';
import { localeCodeSchema } from './locale.js';

/**
 * Scoring and gamification read shapes (docs/05-API.md § Scoring and gamification;
 * docs/04-DATA-MODEL.md § 8 — Scoring, badges, certificates).
 *
 * `user_stats` and `leaderboard_entries` are recomputable caches, not sources of truth
 * (`AGENTS.md` hard rule 7; `04-DATA-MODEL.md` § 8: "fully recomputable from
 * `point_events` and `test_attempts`"). These schemas describe what the cache currently
 * holds — freshness beyond the next `scoring.rebuild` run is a backend concern, not a
 * contract one.
 */

// ——— GET /me/stats ———

/**
 * `GET /me/stats` — the caller's own `user_stats` row, unwrapped (single resource).
 *
 * `totalPoints` is a SIGNED integer (owner ruling, 2026-08-29): it is a plain
 * `SUM(point_events.points)` over an append-only ledger that can carry negative
 * `penalty` rows, so a user with enough penalties can have a genuinely negative total.
 * `nonnegative()` here would turn that honest sum into a 500 on `/me/stats` instead of
 * showing it — do not add it back.
 */
export const meStatsResponseSchema = z.object({
  totalPoints: z.number().int(),
  testsAttempted: z.number().int().nonnegative(),
  testsPassed: z.number().int().nonnegative(),
  certificatesCount: z.number().int().nonnegative(),
  currentStreakDays: z.number().int().nonnegative(),
  longestStreakDays: z.number().int().nonnegative(),
  lastActiveDate: z.iso.date().nullable(),
  /**
   * The caller's own rank in the GLOBAL / `all_time` `leaderboard_entries` partition
   * (docs/05-API.md § Scoring and gamification). Nullable: `null` when the caller has no
   * row in that partition yet — no points, or the hourly materialisation job hasn't run
   * since their first points. 1-based like `leaderboardEntrySchema.rank`.
   */
  rank: z.number().int().positive().nullable(),
  updatedAt: z.iso.datetime(),
});
export type MeStatsResponse = z.infer<typeof meStatsResponseSchema>;

// ——— GET /me/points ———

export const POINT_SOURCES = [
  'test_attempt',
  'badge',
  'path_completion',
  'manual_grant',
  'penalty',
] as const;
export const pointSourceSchema = z.enum(POINT_SOURCES);
export type PointSource = z.infer<typeof pointSourceSchema>;

/**
 * One row of the caller's own `point_events` ledger. `points` is signed — a `penalty`
 * award is a negative row, never a positive row subtracted elsewhere; the ledger is
 * append-only (`AGENTS.md` hard rule 6).
 */
export const pointEventSchema = z.object({
  id: z.uuid(),
  sourceType: pointSourceSchema,
  sourceId: z.uuid().nullable(),
  points: z.number().int(),
  reason: z.string().nullable(),
  createdAt: z.iso.datetime(),
});
export type PointEvent = z.infer<typeof pointEventSchema>;

/** `GET /me/points` query — cursor pagination only, never `page`/`offset`. */
export const mePointsQuerySchema = z.object({
  limit: z.coerce.number().int().optional(),
  cursor: z.string().optional(),
});
export type MePointsQuery = z.infer<typeof mePointsQuerySchema>;

export const mePointsResponseSchema = z.object({
  data: z.array(pointEventSchema),
  meta: cursorPaginationMetaSchema,
});
export type MePointsResponse = z.infer<typeof mePointsResponseSchema>;

// ——— GET /me/badges ———

export const BADGE_KINDS = ['automatic', 'manual'] as const;
export const badgeKindSchema = z.enum(BADGE_KINDS);
export type BadgeKind = z.infer<typeof badgeKindSchema>;

/**
 * One earned badge — `user_badges` joined to `badges` and the resolved
 * `badge_translations` row. `name`/`description` are resolved to the requested locale,
 * never a translation map, matching the public-read convention in `taxonomy.ts` and
 * `content.ts`; `translationFallback` follows the `content.ts` precedent (`true` when the
 * requested locale had no translation and another locale was served).
 *
 * `badges.rule` and `badges.is_active` describe the awarding *definition*, not the
 * earned record, and are deliberately left out of this read-facing shape.
 */
export const userBadgeSchema = z.object({
  id: z.uuid(),
  slug: z.string(),
  kind: badgeKindSchema,
  iconMediaId: z.uuid().nullable(),
  pointsReward: z.number().int().nonnegative(),
  locale: localeCodeSchema,
  translationFallback: z.boolean(),
  name: z.string(),
  description: z.string(),
  awardedAt: z.iso.datetime(),
  reason: z.string().nullable(),
});
export type UserBadge = z.infer<typeof userBadgeSchema>;

export const meBadgesQuerySchema = z.object({
  limit: z.coerce.number().int().optional(),
  cursor: z.string().optional(),
});
export type MeBadgesQuery = z.infer<typeof meBadgesQuerySchema>;

export const meBadgesResponseSchema = z.object({
  data: z.array(userBadgeSchema),
  meta: cursorPaginationMetaSchema,
});
export type MeBadgesResponse = z.infer<typeof meBadgesResponseSchema>;

// ——— GET /leaderboard ———

export const LEADERBOARD_SCOPES = ['global', 'category', 'teacher'] as const;
export const leaderboardScopeSchema = z.enum(LEADERBOARD_SCOPES);
export type LeaderboardScope = z.infer<typeof leaderboardScopeSchema>;

export const LEADERBOARD_PERIODS = ['all_time', 'monthly', 'weekly'] as const;
export const leaderboardPeriodSchema = z.enum(LEADERBOARD_PERIODS);
export type LeaderboardPeriod = z.infer<typeof leaderboardPeriodSchema>;

/**
 * `GET /leaderboard` query (docs/05-API.md § Scoring and gamification). `scope=category`
 * and `scope=teacher` require `scopeId` — the category or teacher the board is scoped
 * to; `scope=global` never carries one. Modelled as a discriminated union so the
 * requirement is structural, the same pattern `createContentRequestSchema` (`content.ts`)
 * uses for `type: 'video'` requiring `videoUrl`.
 */
export const leaderboardQuerySchema = z.discriminatedUnion('scope', [
  z.strictObject({
    scope: z.literal('global'),
    period: leaderboardPeriodSchema,
    limit: z.coerce.number().int().optional(),
    cursor: z.string().optional(),
  }),
  z.strictObject({
    scope: z.literal('category'),
    scopeId: z.uuid(),
    period: leaderboardPeriodSchema,
    limit: z.coerce.number().int().optional(),
    cursor: z.string().optional(),
  }),
  z.strictObject({
    scope: z.literal('teacher'),
    scopeId: z.uuid(),
    period: leaderboardPeriodSchema,
    limit: z.coerce.number().int().optional(),
    cursor: z.string().optional(),
  }),
]);
export type LeaderboardQuery = z.infer<typeof leaderboardQuerySchema>;

/**
 * One `leaderboard_entries` row for the requested scope/period — scope, `scopeId` and
 * period are echoed by the query, not repeated per row.
 *
 * `displayName` is hydrated at read time from `auth_user.name` (docs/05-API.md §
 * Scoring and gamification) — the same source `CertificatesRepository.findDisplayName`
 * reads for the same purpose, in the (separate) certificates module — `leaderboard_entries`
 * itself carries only `userId`. It is REQUIRED, not
 * nullable: `auth_user.name` is `NOT NULL`, and `leaderboard_entries.user_id` references
 * `auth_user(id) ON DELETE CASCADE` (docs/04-DATA-MODEL.md § 8), so a leaderboard row can
 * never outlive the user it names — there is no orphan row for the join to miss.
 *
 * `computedAt` is per row on purpose, not hoisted to the response `meta`: the
 * materialisation job writes every row of a run in one transaction, so in practice every
 * row from the same run shares an instant, but the schema makes no promise that rows
 * from different `(scope, scopeId, period)` partitions do.
 */
export const leaderboardEntrySchema = z.object({
  userId: z.string(),
  displayName: z.string(),
  rank: z.number().int().positive(),
  points: z.number().int(),
  computedAt: z.iso.datetime(),
});
export type LeaderboardEntry = z.infer<typeof leaderboardEntrySchema>;

export const leaderboardResponseSchema = z.object({
  data: z.array(leaderboardEntrySchema),
  meta: cursorPaginationMetaSchema,
});
export type LeaderboardResponse = z.infer<typeof leaderboardResponseSchema>;
