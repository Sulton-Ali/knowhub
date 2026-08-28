import { getQueueToken } from '@nestjs/bullmq';
import { Test } from '@nestjs/testing';
import { describe, expect, it, vi } from 'vitest';

import { ScoringRebuildQueueService } from './scoring-rebuild-queue.service';

/**
 * Every identifier this file pins is a LITERAL, never imported from
 * `scoring-rebuild.constants.ts` — same reasoning as `attempts-sweep-queue.service.test.ts`:
 * the constants are the thing under test, so importing them would move both sides of an
 * assertion together and pin nothing.
 *
 * - `scoring.rebuild` — the queue name, normative in docs/04-DATA-MODEL.md § 8.
 * - `rebuild` — the job name the `@Processor` dispatches on.
 */
async function createService(queue: unknown): Promise<ScoringRebuildQueueService> {
  const moduleRef = await Test.createTestingModule({
    providers: [
      ScoringRebuildQueueService,
      // Literal token: if `SCORING_REBUILD_QUEUE` is renamed, `@InjectQueue` asks for a
      // token nothing provides and this module fails to compile.
      { provide: getQueueToken('scoring.rebuild'), useValue: queue },
    ],
  }).compile();

  return moduleRef.get(ScoringRebuildQueueService);
}

describe('ScoringRebuildQueueService', () => {
  it('enqueues a full rebuild with an empty payload, retrying up to 3 times with exponential backoff', async () => {
    const add = vi.fn(async () => undefined);
    const service = await createService({ add });

    await service.enqueueFullRebuild();

    expect(add).toHaveBeenCalledWith(
      'rebuild',
      {},
      expect.objectContaining({
        removeOnComplete: 100,
        removeOnFail: 500,
        attempts: 3,
        backoff: { type: 'exponential', delay: 1000 },
      }),
    );
  });

  it('enqueues a per-user rebuild with the userId payload, retrying up to 3 times with exponential backoff', async () => {
    const add = vi.fn(async () => undefined);
    const service = await createService({ add });

    await service.enqueueUserRebuild('student-1');

    expect(add).toHaveBeenCalledWith(
      'rebuild',
      { userId: 'student-1' },
      expect.objectContaining({
        removeOnComplete: 100,
        removeOnFail: 500,
        attempts: 3,
        backoff: { type: 'exponential', delay: 1000 },
      }),
    );
  });

  it('registers the nightly full-rebuild scheduler at 03:00 UTC daily under a stable job id', async () => {
    const upsertJobScheduler = vi.fn(async () => undefined);
    const service = await createService({ upsertJobScheduler });

    await service.ensureScheduledFullRebuild();

    expect(upsertJobScheduler).toHaveBeenCalledWith(
      // Literal token: `SCORING_REBUILD_SCHEDULE_JOB_ID` is the thing under test, same
      // reasoning as the queue/job name literals in this file's own header.
      'scoring-rebuild-nightly',
      // `tz: 'UTC'` is pinned alongside the pattern: cron-parser 5.x with no `tz` resolves
      // in the PROCESS timezone, not UTC, so a missing `tz` here would silently detach
      // "0 3 * * *" from the "03:00 UTC" it is named for.
      { pattern: '0 3 * * *', tz: 'UTC' },
      expect.objectContaining({
        name: 'rebuild',
        data: {},
        opts: expect.objectContaining({ removeOnComplete: 100, removeOnFail: 500 }),
      }),
    );
  });
});
