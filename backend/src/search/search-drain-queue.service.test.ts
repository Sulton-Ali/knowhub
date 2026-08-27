import { getQueueToken } from '@nestjs/bullmq';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { describe, expect, it, vi } from 'vitest';

import type { Env } from '../config/env.schema';
import { SearchDrainQueueService } from './search-drain-queue.service';

/**
 * Every identifier this file pins is written as a LITERAL, never imported from
 * `search-drain.constants.ts`: the constants are the thing under test, so importing
 * them would move both sides of an assertion together and pin nothing. Each rename has
 * operational bite a green suite must not hide.
 *
 * - `search.drain` — the queue name (ADR-002). A rename means `@InjectQueue` asks Nest
 *   for a token nothing provides, so the module fails to compile at boot — but a
 *   partial rename leaves `search_outbox` rows enqueued under a queue the drain worker
 *   never listens on, so writes never become searchable and the outbox backs up
 *   silently (the periodic sweep would eventually pick the same rows up by polling
 *   Postgres directly, but only if its own queue name matches too — see below).
 * - `search-drain-sweep` — the repeatable scheduler's id. `upsertJobScheduler` upserts
 *   BY id, so a rename does not replace the old scheduler: it leaves the old one
 *   running in Redis and adds a second, and the outbox gets drained twice as often as
 *   configured, silently doubling load against Meilisearch.
 * - `drain` — the job name the `@Processor` dispatches on. A rename here means both the
 *   best-effort enqueue and the scheduled sweep produce jobs the processor's named-job
 *   routing never matches, so `search_outbox` rows are never actually drained.
 * - The interval is env-driven via `SEARCH_DRAIN_INTERVAL_MS` (`ConfigService<Env,
 *   true>`), not a literal — so this file pins that the CONFIGURED value, not some
 *   hardcoded default, is what actually reaches `upsertJobScheduler`. A distinctive
 *   stub value (not `2000`, the env default, and not a round number code might invent
 *   by accident) proves the value flows through rather than being silently ignored in
 *   favour of a hardcoded fallback.
 */
const distinctiveIntervalMs = 424_242;

function configService(): ConfigService<Env, true> {
  return {
    get: vi.fn((key: keyof Env) => {
      if (key === 'SEARCH_DRAIN_INTERVAL_MS') {
        return distinctiveIntervalMs;
      }
      throw new Error(`unexpected config key ${String(key)}`);
    }),
  } as unknown as ConfigService<Env, true>;
}

async function createService(
  queue: unknown,
  config: ConfigService<Env, true> = configService(),
): Promise<SearchDrainQueueService> {
  const moduleRef = await Test.createTestingModule({
    providers: [
      SearchDrainQueueService,
      // Literal token: if `SEARCH_DRAIN_QUEUE` is renamed, `@InjectQueue` asks for a
      // token nothing provides and this module fails to compile.
      { provide: getQueueToken('search.drain'), useValue: queue },
      { provide: ConfigService, useValue: config },
    ],
  }).compile();

  return moduleRef.get(SearchDrainQueueService);
}

describe('SearchDrainQueueService', () => {
  it('registers the sweep scheduler with the configured interval reaching upsertJobScheduler', async () => {
    const upsertJobScheduler = vi.fn(async () => undefined);
    const service = await createService({ upsertJobScheduler });

    await service.ensureScheduledSweep();

    expect(upsertJobScheduler).toHaveBeenCalledWith(
      'search-drain-sweep',
      { every: distinctiveIntervalMs },
      expect.objectContaining({ name: 'drain', data: {} }),
    );
  });

  it('enqueues the best-effort drain under the drain job name', async () => {
    const add = vi.fn(async () => ({ id: 'job-1' }));
    const service = await createService({ add });

    await service.enqueueDrainBestEffort();

    expect(add).toHaveBeenCalledWith(
      'drain',
      {},
      expect.objectContaining({ attempts: 3 }),
    );
  });

  it('resolves instead of propagating when the best-effort enqueue throws', async () => {
    const add = vi.fn(async () => {
      throw new Error('redis unreachable');
    });
    const service = await createService({ add });

    await expect(service.enqueueDrainBestEffort()).resolves.toBeUndefined();
  });
});
