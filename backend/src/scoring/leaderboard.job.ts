import { z } from 'zod';

/**
 * `leaderboard.materialise` payload. Empty on purpose: unlike `scoring.rebuild`'s
 * `{ userId }` per-user path, there is no cheaper partial recompute here — `RANK()`
 * needs the whole `(scope, scopeId, period)` partition to produce a correct ranking, so
 * every run recomputes every partition. `.strict()` matches every other job payload in
 * this codebase (`scoring-rebuild.job.ts`, `attempts-sweep.job.ts`) — an unexpected extra
 * field fails loudly rather than being silently dropped.
 */
export const leaderboardMaterialiseJobPayloadSchema = z.object({}).strict();

export type LeaderboardMaterialiseJobPayload = z.infer<
  typeof leaderboardMaterialiseJobPayloadSchema
>;
