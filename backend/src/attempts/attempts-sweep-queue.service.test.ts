import { getQueueToken } from '@nestjs/bullmq';
import { Test } from '@nestjs/testing';
import { describe, expect, it, vi } from 'vitest';

import { AttemptsSweepQueueService } from './attempts-sweep-queue.service';

/**
 * Every identifier this file pins is written as a LITERAL, never imported from
 * `attempts-sweep.constants.ts`: the constants are the thing under test, so importing
 * them would move both sides of an assertion together and pin nothing. Each rename has
 * operational bite a green suite must not hide.
 *
 * - `attempts.sweep` — the queue name, NORMATIVE in `docs/04-DATA-MODEL.md` § 7. A rename
 *   drifts from the spec and orphans whatever is already queued under the old name.
 * - `attempts-sweep` — the repeatable scheduler's id. `upsertJobScheduler` upserts BY id,
 *   so a rename does not replace the old scheduler: it leaves it running in Redis and
 *   adds a second one, and the sweep then runs twice a minute, silently.
 * - `sweep` — the job name the `@Processor` dispatches on.
 * - `60_000` — the cadence, which IS the worst-case lockout window for a student whose
 *   attempt has expired (see `attempts-sweep.constants.ts`).
 */
async function createService(queue: unknown): Promise<AttemptsSweepQueueService> {
  const moduleRef = await Test.createTestingModule({
    providers: [
      AttemptsSweepQueueService,
      // Literal token: if `ATTEMPTS_SWEEP_QUEUE` is renamed, `@InjectQueue` asks for a
      // token nothing provides and this module fails to compile.
      { provide: getQueueToken('attempts.sweep'), useValue: queue },
    ],
  }).compile();

  return moduleRef.get(AttemptsSweepQueueService);
}

describe('AttemptsSweepQueueService', () => {
  it('injects the queue registered under the attempts.sweep name', async () => {
    const service = await createService({ upsertJobScheduler: vi.fn(async () => undefined) });

    expect(service).toBeInstanceOf(AttemptsSweepQueueService);
  });

  it('registers the one-minute sweep scheduler on worker boot', async () => {
    const upsertJobScheduler = vi.fn(async () => undefined);
    const service = await createService({ upsertJobScheduler });

    await service.ensureScheduledSweep();

    expect(upsertJobScheduler).toHaveBeenCalledWith(
      'attempts-sweep',
      { every: 60_000 },
      expect.objectContaining({ name: 'sweep', data: {} }),
    );
  });
});
