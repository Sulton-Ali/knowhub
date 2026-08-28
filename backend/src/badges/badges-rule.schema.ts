import { z } from 'zod';

/**
 * The four MVP `badges.rule` jsonb shapes (docs/04-DATA-MODEL.md § 8, owner ruling
 * 2026-08-28). Validated at READ time, not by a database constraint — `badges.rule` is
 * plain `jsonb`, nullable, with no CHECK. Internal to the evaluator: `GET /me/badges`
 * deliberately never serialises `rule` (`packages/contracts/src/scoring.ts`,
 * `userBadgeSchema`'s own comment — "the awarding definition, not the earned record"), so
 * this schema has no reason to live in `packages/contracts`.
 */
export const badgeRuleSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('tests_passed'), count: z.number().int().positive() }),
  z.object({ type: z.literal('total_points'), points: z.number().int().positive() }),
  z.object({ type: z.literal('perfect_score') }),
  z.object({
    type: z.literal('tests_passed_in_category'),
    categoryId: z.uuid(),
    count: z.number().int().positive(),
  }),
]);
export type BadgeRule = z.infer<typeof badgeRuleSchema>;
