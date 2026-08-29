import { describe, expect, it, vi } from 'vitest';

import { encodeCursor } from '../http/cursor-pagination';
import { LeaderboardService } from './leaderboard.service';
import type { LeaderboardEntryRow, LeaderboardReadRepository } from './leaderboard-read.repository';

function makeRepository(
  overrides: Partial<LeaderboardReadRepository> = {},
): LeaderboardReadRepository {
  return {
    listEntries: vi.fn(async () => []),
    ...overrides,
  } as unknown as LeaderboardReadRepository;
}

function makeRow(overrides: Partial<LeaderboardEntryRow> = {}): LeaderboardEntryRow {
  return {
    userId: 'student-1',
    displayName: 'Student One',
    rank: 1,
    points: 30,
    computedAt: new Date('2026-08-27T00:00:00.000Z'),
    ...overrides,
  };
}

describe('LeaderboardService.listEntries', () => {
  it('requests limit+1 rows to detect hasMore, and passes scope/period through unchanged', async () => {
    const listEntries = vi.fn(async () => [makeRow()]);
    const repository = makeRepository({ listEntries });
    const service = new LeaderboardService(repository);

    await service.listEntries({ scope: 'global', period: 'weekly', limit: 5 });

    expect(listEntries).toHaveBeenCalledWith(
      expect.objectContaining({
        scope: 'global',
        scopeId: undefined,
        period: 'weekly',
        limit: 6,
      }),
    );
  });

  it('forwards scopeId for scope=category/teacher', async () => {
    const listEntries = vi.fn(async () => []);
    const repository = makeRepository({ listEntries });
    const service = new LeaderboardService(repository);

    await service.listEntries({
      scope: 'category',
      scopeId: 'cat-1',
      period: 'all_time',
    });

    expect(listEntries).toHaveBeenCalledWith(expect.objectContaining({ scopeId: 'cat-1' }));
  });

  it('never forwards a scopeId for scope=global, even if the caller-decoded query carried one', async () => {
    const listEntries = vi.fn(async () => []);
    const repository = makeRepository({ listEntries });
    const service = new LeaderboardService(repository);

    // The discriminated union query schema never lets scope=global carry a scopeId, but
    // this pins the service's own defence in depth regardless of what upstream sends.
    await service.listEntries({
      scope: 'global',
      period: 'all_time',
      // @ts-expect-error — exercising a shape the contract forbids
      scopeId: 'should-be-ignored',
    });

    expect(listEntries).toHaveBeenCalledWith(expect.objectContaining({ scopeId: undefined }));
  });

  it('maps rows to the leaderboard entry shape and reports hasMore/nextCursor from the extra row', async () => {
    const rows = [makeRow({ rank: 1, userId: 'a' }), makeRow({ rank: 2, userId: 'b' })];
    const repository = makeRepository({ listEntries: vi.fn(async () => rows) });
    const service = new LeaderboardService(repository);

    const page = await service.listEntries({ scope: 'global', period: 'all_time', limit: 1 });

    expect(page.data).toEqual([
      {
        userId: 'a',
        displayName: 'Student One',
        rank: 1,
        points: 30,
        computedAt: '2026-08-27T00:00:00.000Z',
      },
    ]);
    expect(page.meta.hasMore).toBe(true);
    expect(page.meta.nextCursor).toBeDefined();
  });

  it('rejects a cursor that is not valid base64url JSON', async () => {
    const repository = makeRepository();
    const service = new LeaderboardService(repository);

    await expect(
      service.listEntries({
        scope: 'global',
        period: 'all_time',
        cursor: 'not-base64url json',
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('rejects a cursor missing the expected rank/userId fields', async () => {
    const repository = makeRepository();
    const service = new LeaderboardService(repository);
    const badCursor = encodeCursor({ somethingElse: true });

    await expect(
      service.listEntries({ scope: 'global', period: 'all_time', cursor: badCursor }),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it.each([
    ['negative', -5],
    ['zero', 0],
    ['non-integer', 1.5],
  ])('rejects a cursor with an out-of-range rank (%s)', async (_label, rank) => {
    const repository = makeRepository();
    const service = new LeaderboardService(repository);
    const badCursor = encodeCursor({ rank, userId: 'user-3' });

    await expect(
      service.listEntries({ scope: 'global', period: 'all_time', cursor: badCursor }),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('decodes a well-formed (rank, userId) cursor and forwards it as the after filter', async () => {
    const listEntries = vi.fn(async () => []);
    const repository = makeRepository({ listEntries });
    const service = new LeaderboardService(repository);
    const cursor = encodeCursor({ rank: 3, userId: 'user-3' });

    await service.listEntries({ scope: 'global', period: 'all_time', cursor });

    expect(listEntries).toHaveBeenCalledWith(
      expect.objectContaining({ after: { rank: 3, userId: 'user-3' } }),
    );
  });
});
