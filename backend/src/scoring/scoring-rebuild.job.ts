import { z } from 'zod';

/**
 * `scoring.rebuild` payload. An absent (or `undefined`) `userId` is a FULL rebuild — every
 * user with ledger/attempt/certificate activity; a present `userId` rebuilds that one user
 * only. `.strict()` matches every other job payload in this codebase (`attempts-sweep.job.ts`,
 * `search-reindex.job.ts`) — an unexpected extra field fails loudly rather than being
 * silently dropped.
 */
export const scoringRebuildJobPayloadSchema = z
  .object({
    userId: z.string().min(1).optional(),
  })
  .strict();

export type ScoringRebuildJobPayload = z.infer<typeof scoringRebuildJobPayloadSchema>;
