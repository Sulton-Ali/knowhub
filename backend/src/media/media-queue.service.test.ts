import { getQueueToken } from '@nestjs/bullmq';
import { Test } from '@nestjs/testing';
import { describe, expect, it, vi } from 'vitest';

import { MediaQueueService } from './media-queue.service';

/**
 * Every identifier this file pins is written as a LITERAL, never imported from
 * `media-process.constants.ts`: the constants are the thing under test, so importing
 * them would move both sides of an assertion together and pin nothing. Each rename has
 * operational bite a green suite must not hide.
 *
 * - `media.process` — the queue name, NORMATIVE in `docs/03-ARCHITECTURE.md` § Image
 *   upload. It also doubles as the content-type verifier's queue: a rename here means
 *   `@InjectQueue` asks Nest for a token nothing provides, so the module fails to
 *   compile at boot rather than silently — but a partial rename (API side only) leaves
 *   uploads enqueued under a name the worker never listens on, so covers never process
 *   and stay stuck at their placeholder image forever.
 * - `process` — the job name the worker's `@Processor` dispatches on. A rename here
 *   means jobs land in the right queue but the processor's named-job routing never
 *   matches, so every uploaded image queues and silently never processes.
 */
async function createService(queue: unknown): Promise<MediaQueueService> {
  const moduleRef = await Test.createTestingModule({
    providers: [
      MediaQueueService,
      // Literal token: if `MEDIA_PROCESS_QUEUE` is renamed, `@InjectQueue` asks for a
      // token nothing provides and this module fails to compile.
      { provide: getQueueToken('media.process'), useValue: queue },
    ],
  }).compile();

  return moduleRef.get(MediaQueueService);
}

describe('MediaQueueService', () => {
  it('enqueues under the media.process queue and process job name', async () => {
    const add = vi.fn().mockResolvedValue({ id: '660e8400-e29b-41d4-a716-446655440000' });
    const queue = {
      getJob: vi.fn(async () => undefined),
      add,
    };

    const service = await createService(queue);
    await service.enqueueProcess('660e8400-e29b-41d4-a716-446655440000');

    expect(add).toHaveBeenCalledWith(
      'process',
      { mediaId: '660e8400-e29b-41d4-a716-446655440000' },
      expect.objectContaining({ jobId: '660e8400-e29b-41d4-a716-446655440000' }),
    );
  });

  it('treats duplicate jobId add errors as success', async () => {
    const queue = {
      getJob: vi
        .fn()
        .mockResolvedValueOnce(undefined)
        .mockResolvedValueOnce({ id: '660e8400-e29b-41d4-a716-446655440001' }),
      add: vi.fn(async () => {
        throw new Error('Job 660e8400-e29b-41d4-a716-446655440001 already exists');
      }),
    };

    const service = await createService(queue);
    await expect(
      service.enqueueProcess('660e8400-e29b-41d4-a716-446655440001'),
    ).resolves.toBeUndefined();
  });
});
