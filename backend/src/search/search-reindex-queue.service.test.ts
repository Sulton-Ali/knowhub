import { getQueueToken } from '@nestjs/bullmq';
import { Test } from '@nestjs/testing';
import { describe, expect, it, vi } from 'vitest';

import { SearchReindexQueueService } from './search-reindex-queue.service';

/**
 * Every identifier this file pins is written as a LITERAL, never imported from
 * `search-reindex.constants.ts`: the constants are the thing under test, so importing
 * them would move both sides of an assertion together and pin nothing. Each rename has
 * operational bite a green suite must not hide.
 *
 * - `search.reindex` — the queue name (ADR-002). A rename means `@InjectQueue` asks
 *   Nest for a token nothing provides, so the module fails to compile at boot — but a
 *   partial rename leaves the scheduler upserting under a queue the worker never
 *   listens on, so the nightly self-healing rebuild that ADR-002 depends on to correct
 *   any missed `search.drain` writes silently stops running.
 * - `search-reindex-nightly` — the repeatable scheduler's id. `upsertJobScheduler`
 *   upserts BY id, so a rename does not replace the old scheduler: it leaves the old
 *   one running in Redis and adds a second, and Meilisearch gets a full rebuild + swap
 *   twice a night, silently doubling load.
 * - `reindex` — the job name the `@Processor` dispatches on. A rename here means the
 *   scheduler enqueues jobs the processor's named-job routing never matches, so the
 *   nightly rebuild queues and never actually runs.
 * - `86_400_000` — the fixed nightly cadence (Phase 3 uses no env knob here, unlike
 *   `search.drain`). A drift silently changes how long Meilisearch can stay out of
 *   sync with Postgres before the self-healing backstop catches it.
 */
async function createService(queue: unknown): Promise<SearchReindexQueueService> {
  const moduleRef = await Test.createTestingModule({
    providers: [
      SearchReindexQueueService,
      // Literal token: if `SEARCH_REINDEX_QUEUE` is renamed, `@InjectQueue` asks for a
      // token nothing provides and this module fails to compile.
      { provide: getQueueToken('search.reindex'), useValue: queue },
    ],
  }).compile();

  return moduleRef.get(SearchReindexQueueService);
}

describe('SearchReindexQueueService', () => {
  it('registers the nightly reindex scheduler on worker boot', async () => {
    const upsertJobScheduler = vi.fn(async () => undefined);
    const service = await createService({ upsertJobScheduler });

    await service.ensureScheduledReindex();

    expect(upsertJobScheduler).toHaveBeenCalledWith(
      'search-reindex-nightly',
      { every: 86_400_000 },
      expect.objectContaining({ name: 'reindex', data: {} }),
    );
  });
});
