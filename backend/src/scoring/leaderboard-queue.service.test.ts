import { getQueueToken } from '@nestjs/bullmq';
import { Test } from '@nestjs/testing';
import { describe, expect, it, vi } from 'vitest';

import { LeaderboardQueueService } from './leaderboard-queue.service';

/**
 * Every identifier this file pins is a LITERAL, never imported from
 * `leaderboard.constants.ts` — same reasoning as `scoring-rebuild-queue.service.test.ts`:
 * the constants are the thing under test, so importing them would move both sides of an
 * assertion together and pin nothing.
 *
 * - `leaderboard.materialise` — the queue name, normative in docs/05-API.md § Scoring and
 *   gamification.
 * - `materialise` — the job name the `@Processor` dispatches on.
 */
async function createService(queue: unknown): Promise<LeaderboardQueueService> {
  const moduleRef = await Test.createTestingModule({
    providers: [
      LeaderboardQueueService,
      // Literal token: if `LEADERBOARD_MATERIALISE_QUEUE` is renamed, `@InjectQueue` asks
      // for a token nothing provides and this module fails to compile.
      { provide: getQueueToken('leaderboard.materialise'), useValue: queue },
    ],
  }).compile();

  return moduleRef.get(LeaderboardQueueService);
}

describe('LeaderboardQueueService', () => {
  it('enqueues a materialise run with an empty payload, retrying up to 3 times with exponential backoff', async () => {
    const add = vi.fn(async () => undefined);
    const service = await createService({ add });

    await service.enqueueMaterialise();

    expect(add).toHaveBeenCalledWith(
      'materialise',
      {},
      expect.objectContaining({
        removeOnComplete: 100,
        removeOnFail: 500,
        attempts: 3,
        backoff: { type: 'exponential', delay: 1000 },
      }),
    );
  });

  it('registers the hourly materialise scheduler at minute 0 UTC every hour under a stable job id', async () => {
    const upsertJobScheduler = vi.fn(async () => undefined);
    const service = await createService({ upsertJobScheduler });

    await service.ensureScheduledMaterialise();

    expect(upsertJobScheduler).toHaveBeenCalledWith(
      // Literal token: `LEADERBOARD_MATERIALISE_SCHEDULE_JOB_ID` is the thing under
      // test, same reasoning as the queue/job name literals in this file's own header.
      'leaderboard-materialise-hourly',
      // `tz: 'UTC'` is pinned alongside the pattern: cron-parser 5.x with no `tz`
      // resolves in the PROCESS timezone, not UTC, so a missing `tz` here would silently
      // detach "0 * * * *" from the "hourly, UTC" it is named for.
      { pattern: '0 * * * *', tz: 'UTC' },
      expect.objectContaining({
        name: 'materialise',
        data: {},
        opts: expect.objectContaining({ removeOnComplete: 100, removeOnFail: 500 }),
      }),
    );
  });
});
