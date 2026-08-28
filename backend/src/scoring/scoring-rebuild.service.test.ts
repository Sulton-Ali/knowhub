import { describe, expect, it, vi } from 'vitest';

import { ScoringRebuildService } from './scoring-rebuild.service';
import type { ScoringRebuildRepository } from './scoring-rebuild.repository';

describe('ScoringRebuildService.rebuild', () => {
  it('runs a full rebuild when the payload carries no userId', async () => {
    const rebuildAll = vi.fn(async () => ({ usersUpdated: 7 }));
    const rebuildForUser = vi.fn(async () => undefined);
    const repository = { rebuildAll, rebuildForUser } as unknown as ScoringRebuildRepository;
    const service = new ScoringRebuildService(repository);

    const result = await service.rebuild({});

    expect(rebuildAll).toHaveBeenCalledOnce();
    expect(rebuildForUser).not.toHaveBeenCalled();
    expect(result).toEqual({ usersUpdated: 7 });
  });

  it('runs a per-user rebuild when the payload carries a userId', async () => {
    const rebuildAll = vi.fn(async () => ({ usersUpdated: 0 }));
    const rebuildForUser = vi.fn(async () => undefined);
    const repository = { rebuildAll, rebuildForUser } as unknown as ScoringRebuildRepository;
    const service = new ScoringRebuildService(repository);

    const result = await service.rebuild({ userId: 'student-1' });

    expect(rebuildForUser).toHaveBeenCalledWith('student-1');
    expect(rebuildAll).not.toHaveBeenCalled();
    expect(result).toEqual({ usersUpdated: 1 });
  });
});
