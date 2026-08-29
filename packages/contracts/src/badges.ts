import { z } from 'zod';

import { userBadgeSchema } from './scoring.js';

/**
 * `POST /badges/{id}/award` shapes (docs/05-API.md § Scoring and gamification;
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
