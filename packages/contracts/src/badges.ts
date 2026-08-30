import { z } from 'zod';

import { cursorPaginationMetaSchema } from './cursor-pagination.js';
import { localeCodeSchema } from './locale.js';
import { badgeKindSchema, userBadgeSchema } from './scoring.js';

/**
 * `POST /badges/{id}/award` and `POST`/`PATCH`/`DELETE /admin/badges` shapes
 * (docs/05-API.md § Scoring and gamification, § Moderation (admin panel);
 * docs/04-DATA-MODEL.md § 8 — Scoring, badges, certificates).
 *
 * Split out of `scoring.ts` the same way `badges.schema.ts` is split out of
 * `scoring.schema.ts` on the backend: badges are a distinct sub-domain of § 8, not the
 * points-ledger reads `scoring.ts` otherwise carries.
 */

/**
 * Body of a manual award. `userId` matches the `text` (better-auth-issued, not
 * necessarily UUID) id every other contract in this repo uses for a target user
 * (`leaderboardEntrySchema.userId`, `scoring.ts`). `reason` is optional free text for the
 * `user_badges.reason` column — never a display sentence the API itself generates.
 */
export const awardBadgeRequestSchema = z.strictObject({
  userId: z.string().min(1),
  reason: z.string().min(1).max(500).optional(),
});
export type AwardBadgeRequest = z.infer<typeof awardBadgeRequestSchema>;

/**
 * The awarded (or already-held — this endpoint is idempotent, docs/05-API.md) `user_badges`
 * row, resolved the same way `GET /me/badges` resolves one. `awardedBy` is the teacher's
 * user id; always set here, unlike `userBadgeSchema`'s automatic-award rows where it is
 * `NULL`. `userId` is the recipient — `userBadgeSchema` omits it because `GET /me/badges`
 * is already scoped to the caller, but this endpoint's `@Audited` `after` payload IS this
 * response, and an audit row that can't name who received the badge without a join back
 * to `user_badges` defeats the point of auditing a manual award.
 */
export const awardBadgeResponseSchema = userBadgeSchema.extend({
  userId: z.string().min(1),
  awardedBy: z.string(),
});
export type AwardBadgeResponse = z.infer<typeof awardBadgeResponseSchema>;

// ——— POST/PATCH/DELETE /admin/badges ———

/**
 * `badges.rule` (`04-DATA-MODEL.md` § 8) — the four MVP shapes, "owner ruling,
 * 2026-08-28". The doc notes `rule` is validated by this same Zod discriminated union at
 * READ time (evaluator), not by a DB constraint, so an already-stored row can carry a
 * shape an older evaluator does not recognise and gets skipped rather than crashed.
 * Flagged judgment call: this contract still validates `rule` on WRITE (create/PATCH)
 * against the four known shapes — an admin badge editor has no reason to write a shape
 * its own evaluator does not know, and rejecting garbage on write is strictly safer than
 * accepting it. This does not contradict the read-time note; it only says nothing here
 * writes an unrecognised shape on purpose.
 */
export const badgeRuleSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('tests_passed'), count: z.number().int().positive() }),
  z.strictObject({ type: z.literal('total_points'), points: z.number().int().positive() }),
  z.strictObject({ type: z.literal('perfect_score') }),
  z.strictObject({
    type: z.literal('tests_passed_in_category'),
    categoryId: z.uuid(),
    count: z.number().int().positive(),
  }),
]);
export type BadgeRule = z.infer<typeof badgeRuleSchema>;

/** `badge_translations` — both `name` and `description` are `NOT NULL` per locale. */
export const badgeTranslationInputSchema = z.object({
  name: z.string().min(1),
  description: z.string().min(1),
});
export type BadgeTranslationInput = z.infer<typeof badgeTranslationInputSchema>;

export const badgeTranslationsInputSchema = z.partialRecord(
  localeCodeSchema,
  badgeTranslationInputSchema,
);
export type BadgeTranslationsInput = z.infer<typeof badgeTranslationsInputSchema>;

const badgeDefinitionCoreFields = {
  id: z.uuid(),
  slug: z.string(),
  kind: badgeKindSchema,
  iconMediaId: z.uuid().nullable(),
  rule: badgeRuleSchema.nullable(),
  pointsReward: z.number().int().nonnegative(),
  isActive: z.boolean(),
};

/**
 * `POST`/`PATCH /admin/badges` response — the `badges` catalogue row, resolved to one
 * locale the same way `categoryTreeNodeSchema` (`taxonomy.ts`) resolves an admin
 * category write response to one locale rather than echoing every locale's translation
 * back. Same precedent, same limitation: re-fetching another locale's `name`/
 * `description` is not this response's job.
 */
export const badgeDefinitionSchema = z.object({
  ...badgeDefinitionCoreFields,
  locale: localeCodeSchema,
  translationFallback: z.boolean(),
  name: z.string(),
  description: z.string(),
});
export type BadgeDefinition = z.infer<typeof badgeDefinitionSchema>;

/**
 * `POST /admin/badges` — `pointsReward` nonneg validation lives here (Phase 7
 * prerequisite recorded against this task). `slug` collision is `409 SLUG_TAKEN`
 * (`badges.slug` is `UNIQUE`, matching the categories/tags precedent in `taxonomy.ts`
 * even though a badge slug is not locale-scoped).
 */
export const createBadgeRequestSchema = z.strictObject({
  slug: z.string().min(1),
  kind: badgeKindSchema,
  iconMediaId: z.uuid().nullable().optional(),
  rule: badgeRuleSchema.nullable().optional(),
  pointsReward: z.number().int().nonnegative().default(0),
  isActive: z.boolean().optional(),
  translations: badgeTranslationsInputSchema,
});
export type CreateBadgeRequest = z.infer<typeof createBadgeRequestSchema>;

export const patchBadgeRequestSchema = z.strictObject({
  slug: z.string().min(1).optional(),
  kind: badgeKindSchema.optional(),
  iconMediaId: z.uuid().nullable().optional(),
  rule: badgeRuleSchema.nullable().optional(),
  pointsReward: z.number().int().nonnegative().optional(),
  isActive: z.boolean().optional(),
  translations: badgeTranslationsInputSchema.optional(),
});
export type PatchBadgeRequest = z.infer<typeof patchBadgeRequestSchema>;

/**
 * `DELETE /admin/badges/{id}` has no request/response schema — same precedent as
 * `taxonomy.ts`'s category/tag deletes, an empty `204`. `409 BADGE_IN_USE` when
 * `user_badges.badge_id` (`ON DELETE RESTRICT`) has at least one row referencing this
 * badge; deactivate (`PATCH … { isActive: false }`) instead of deleting an awarded badge.
 */

/**
 * `GET /admin/badges` (docs/05-API.md § Moderation (admin panel), owner ruling
 * 2026-08-30). Same `limit`/`cursor` shape as `adminUsersQuerySchema` (`admin.ts`) — no
 * status/active filter, since this listing deliberately includes inactive badges (a
 * moderator managing the catalogue needs to see and reactivate an archived one).
 */
export const adminBadgesQuerySchema = z.object({
  limit: z.coerce.number().int().optional(),
  cursor: z.string().optional(),
});
export type AdminBadgesQuery = z.infer<typeof adminBadgesQuerySchema>;

/**
 * `GET /admin/badges` response — same `{ data, meta }` cursor-page envelope as
 * `adminUsersResponseSchema`. Each row is `badgeDefinitionSchema`, resolved to one locale
 * the same way `POST`/`PATCH /admin/badges` resolve their own response.
 */
export const adminBadgesResponseSchema = z.object({
  data: z.array(badgeDefinitionSchema),
  meta: cursorPaginationMetaSchema,
});
export type AdminBadgesResponse = z.infer<typeof adminBadgesResponseSchema>;
