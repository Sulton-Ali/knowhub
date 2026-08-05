import { describe, expect, it, vi } from 'vitest';

import { MediaQueueService } from './media-queue.service';

describe('MediaQueueService', () => {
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

    const service = new MediaQueueService(queue as never);
    await expect(
      service.enqueueProcess('660e8400-e29b-41d4-a716-446655440001'),
    ).resolves.toBeUndefined();
  });
});
