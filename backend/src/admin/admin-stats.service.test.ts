import { beforeEach, describe, expect, it, vi } from 'vitest';

import { AdminStatsService } from './admin-stats.service';
import type { AdminStatsRepository } from './admin-stats.repository';

describe('AdminStatsService', () => {
  let repository: AdminStatsRepository;
  let service: AdminStatsService;

  beforeEach(() => {
    repository = {
      countUsers: vi.fn(),
      countContent: vi.fn(),
      countAttempts: vi.fn(),
      countModerationQueueDepth: vi.fn(),
    } as unknown as AdminStatsRepository;
    service = new AdminStatsService(repository);
  });

  it('returns null passRatePercent on a zero-attempt denominator, not 0', async () => {
    vi.mocked(repository.countUsers).mockResolvedValue({ total: 5, students: 5, teachers: 1 });
    vi.mocked(repository.countContent).mockResolvedValue({ published: 2, inReview: 1 });
    vi.mocked(repository.countAttempts).mockResolvedValue({ graded: 0, passed: 0 });
    vi.mocked(repository.countModerationQueueDepth).mockResolvedValue(3);

    const stats = await service.getStats();

    expect(stats.attempts).toEqual({ graded: 0, passed: 0, passRatePercent: null });
  });

  it('computes a rounded pass rate percent from a non-zero denominator', async () => {
    vi.mocked(repository.countUsers).mockResolvedValue({ total: 5, students: 5, teachers: 1 });
    vi.mocked(repository.countContent).mockResolvedValue({ published: 2, inReview: 1 });
    vi.mocked(repository.countAttempts).mockResolvedValue({ graded: 3, passed: 1 });
    vi.mocked(repository.countModerationQueueDepth).mockResolvedValue(0);

    const stats = await service.getStats();

    expect(stats.attempts).toEqual({ graded: 3, passed: 1, passRatePercent: 33.33 });
  });

  it('passes user/content/queue-depth counts through unchanged', async () => {
    vi.mocked(repository.countUsers).mockResolvedValue({ total: 10, students: 8, teachers: 2 });
    vi.mocked(repository.countContent).mockResolvedValue({ published: 4, inReview: 6 });
    vi.mocked(repository.countAttempts).mockResolvedValue({ graded: 0, passed: 0 });
    vi.mocked(repository.countModerationQueueDepth).mockResolvedValue(9);

    const stats = await service.getStats();

    expect(stats.users).toEqual({ total: 10, students: 8, teachers: 2 });
    expect(stats.content).toEqual({ published: 4, inReview: 6 });
    expect(stats.moderationQueueDepth).toBe(9);
  });
});
