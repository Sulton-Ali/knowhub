import type { Job } from 'bullmq';
import { describe, expect, it, vi } from 'vitest';

import { ScoringRebuildProcessor } from './scoring-rebuild.processor';
import type { ScoringRebuildJobPayload } from './scoring-rebuild.job';
import type { ScoringRebuildService } from './scoring-rebuild.service';

function makeJob(data: ScoringRebuildJobPayload): Job<ScoringRebuildJobPayload> {
  return { id: 'job-1', data } as Job<ScoringRebuildJobPayload>;
}

describe('ScoringRebuildProcessor', () => {
  it('calls rebuild with an empty payload for a full rebuild', async () => {
    const rebuild = vi.fn(async () => ({ usersUpdated: 3 }));
    const service = { rebuild } as unknown as ScoringRebuildService;
    const processor = new ScoringRebuildProcessor(service);

    await processor.process(makeJob({}));

    expect(rebuild).toHaveBeenCalledWith({});
  });

  it('calls rebuild with the userId payload for a per-user rebuild', async () => {
    const rebuild = vi.fn(async () => ({ usersUpdated: 1 }));
    const service = { rebuild } as unknown as ScoringRebuildService;
    const processor = new ScoringRebuildProcessor(service);

    await processor.process(makeJob({ userId: 'student-1' }));

    expect(rebuild).toHaveBeenCalledWith({ userId: 'student-1' });
  });

  it('rejects a job payload with an unexpected field instead of calling rebuild', async () => {
    const rebuild = vi.fn(async () => ({ usersUpdated: 0 }));
    const service = { rebuild } as unknown as ScoringRebuildService;
    const processor = new ScoringRebuildProcessor(service);
    const badJob = {
      id: 'job-2',
      data: { extra: 'field' },
    } as unknown as Job<ScoringRebuildJobPayload>;

    await expect(processor.process(badJob)).rejects.toThrow();
    expect(rebuild).not.toHaveBeenCalled();
  });
});
