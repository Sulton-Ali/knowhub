import { getQueueToken } from '@nestjs/bullmq';
import { Test } from '@nestjs/testing';
import { describe, expect, it, vi } from 'vitest';

import { LibraryLinkcheckQueueService } from './library-linkcheck-queue.service';

/**
 * Every identifier this file pins is written as a LITERAL, never imported from
 * `library-linkcheck.constants.ts`: the constants are the thing under test, so
 * importing them would move both sides of an assertion together and pin nothing. Each
 * rename has operational bite a green suite must not hide.
 *
 * - `library.linkcheck` — the queue name, NORMATIVE in `docs/04-DATA-MODEL.md` § 5. A
 *   rename means `@InjectQueue` asks Nest for a token nothing provides, so the module
 *   fails to compile at boot — but a partial rename (only the constant, not every
 *   reference) leaves the scheduler upserting under a queue the worker never listens
 *   on, so `last_checked_at`/`is_reachable` silently stop refreshing.
 * - `library-linkcheck-sweep` — the repeatable scheduler's id. `upsertJobScheduler`
 *   upserts BY id, so a rename does not replace the old scheduler: it leaves the
 *   old one running in Redis and adds a second, and the sweep then runs twice a week
 *   against the library catalogue, silently.
 * - `linkcheck` — the job name the `@Processor` dispatches on. A rename here means the
 *   scheduler enqueues jobs the processor's named-job routing never matches, so the
 *   weekly sweep queues and never actually probes any URL.
 * - `7 * 24 * 60 * 60 * 1000` — the weekly cadence documented in
 *   `docs/04-DATA-MODEL.md` § 5. A drift here silently changes how stale a broken
 *   library link can sit before it is caught.
 */
async function createService(queue: unknown): Promise<LibraryLinkcheckQueueService> {
  const moduleRef = await Test.createTestingModule({
    providers: [
      LibraryLinkcheckQueueService,
      // Literal token: if `LIBRARY_LINKCHECK_QUEUE` is renamed, `@InjectQueue` asks for
      // a token nothing provides and this module fails to compile.
      { provide: getQueueToken('library.linkcheck'), useValue: queue },
    ],
  }).compile();

  return moduleRef.get(LibraryLinkcheckQueueService);
}

describe('LibraryLinkcheckQueueService', () => {
  it('registers the weekly sweep scheduler on worker boot', async () => {
    const upsertJobScheduler = vi.fn(async () => undefined);
    const service = await createService({ upsertJobScheduler });

    await service.ensureScheduledSweep();

    expect(upsertJobScheduler).toHaveBeenCalledWith(
      'library-linkcheck-sweep',
      { every: 7 * 24 * 60 * 60 * 1000 },
      expect.objectContaining({
        name: 'linkcheck',
        data: {},
      }),
    );
  });
});
