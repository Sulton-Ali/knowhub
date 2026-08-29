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

  it('enqueues a debounced materialise run under a fixed jobId with a 60s delay, and removes the job immediately once finished', async () => {
    const add = vi.fn(async () => undefined);
    const service = await createService({ add });

    await service.enqueueDebouncedMaterialise();

    expect(add).toHaveBeenCalledWith(
      'materialise',
      {},
      expect.objectContaining({
        // Literal: `LEADERBOARD_MATERIALISE_DEBOUNCE_JOB_ID` is the thing under test —
        // the FIXED id is the entire debounce mechanism (see this file's own header).
        jobId: 'leaderboard-debounce',
        delay: 60_000,
        // NOT `100`/`500` like `enqueueMaterialise` above: a retained (not immediately
        // removed) finished job under this SAME fixed id would block every later
        // debounce window forever — see `enqueueDebouncedMaterialise`'s own comment.
        removeOnComplete: true,
        removeOnFail: true,
        attempts: 3,
        backoff: { type: 'exponential', delay: 1000 },
      }),
    );
  });

  it('a second debounced enqueue while one is already pending does not add a duplicate job (BullMQ jobId no-op)', async () => {
    // BullMQ's own `add` no-ops a repeat call under an existing jobId — it does not
    // throw and does not invoke the queue a second time in any way this service could
    // observe or need to guard against. This pins that `enqueueDebouncedMaterialise`
    // does not add its OWN dedup logic on top: it calls `add` plainly, every time, and
    // trusts BullMQ's jobId collapse to do the work — same posture `enqueueMaterialise`
    // and `ensureScheduledMaterialise` already take toward the queue.
    const add = vi.fn(async () => undefined);
    const service = await createService({ add });

    await service.enqueueDebouncedMaterialise();
    await service.enqueueDebouncedMaterialise();

    expect(add).toHaveBeenCalledTimes(2);
    const expectedOpts = expect.objectContaining({
      jobId: 'leaderboard-debounce',
      delay: 60_000,
    });
    expect(add).toHaveBeenNthCalledWith(1, 'materialise', {}, expectedOpts);
    expect(add).toHaveBeenNthCalledWith(2, 'materialise', {}, expectedOpts);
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
