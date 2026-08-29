import { describe, expect, it, vi } from 'vitest';

import { encodeCursor } from '../http/cursor-pagination';
import { ScoringService } from './scoring.service';
import type { PointEventRow, ScoringRepository, UserStatsRow } from './scoring.repository';

function makeRepository(overrides: Partial<ScoringRepository> = {}): ScoringRepository {
  return {
    findStats: vi.fn(async () => undefined),
    findGlobalRank: vi.fn(async () => undefined),
    listPointEvents: vi.fn(async () => []),
    ...overrides,
  } as unknown as ScoringRepository;
}

describe('ScoringService.getStats', () => {
  it('returns an all-zero response with rank: null for a user with no user_stats row yet — not a 404', async () => {
    const findGlobalRank = vi.fn(async () => 3);
    const repository = makeRepository({ findStats: vi.fn(async () => undefined), findGlobalRank });
    const service = new ScoringService(repository);

    const result = await service.getStats('fresh-user');

    expect(result).toMatchObject({
      totalPoints: 0,
      testsAttempted: 0,
      testsPassed: 0,
      certificatesCount: 0,
      currentStreakDays: 0,
      longestStreakDays: 0,
      lastActiveDate: null,
      rank: null,
    });
    expect(() => new Date(result.updatedAt).toISOString()).not.toThrow();
  });

  it('skips the rank lookup entirely on the zero-row synthesis path — no user_stats row means nothing to rank by', async () => {
    const findGlobalRank = vi.fn(async () => 3);
    const repository = makeRepository({ findStats: vi.fn(async () => undefined), findGlobalRank });
    const service = new ScoringService(repository);

    await service.getStats('fresh-user');

    expect(findGlobalRank).not.toHaveBeenCalled();
  });

  it('maps a real user_stats row through unchanged, including the untouched streak columns, and attaches the materialised rank', async () => {
    const row: UserStatsRow = {
      userId: 'student-1',
      totalPoints: 42,
      testsAttempted: 3,
      testsPassed: 2,
      certificatesCount: 1,
      currentStreakDays: 0,
      longestStreakDays: 0,
      lastActiveDate: null,
      updatedAt: new Date('2026-08-01T00:00:00.000Z'),
    };
    const repository = makeRepository({
      findStats: vi.fn(async () => row),
      findGlobalRank: vi.fn(async () => 7),
    });
    const service = new ScoringService(repository);

    const result = await service.getStats('student-1');

    expect(result).toEqual({
      totalPoints: 42,
      testsAttempted: 3,
      testsPassed: 2,
      certificatesCount: 1,
      currentStreakDays: 0,
      longestStreakDays: 0,
      lastActiveDate: null,
      rank: 7,
      updatedAt: '2026-08-01T00:00:00.000Z',
    });
  });

  it('reports rank: null when the caller has a user_stats row but no leaderboard_entries row yet', async () => {
    const row: UserStatsRow = {
      userId: 'student-1',
      totalPoints: 5,
      testsAttempted: 1,
      testsPassed: 1,
      certificatesCount: 0,
      currentStreakDays: 0,
      longestStreakDays: 0,
      lastActiveDate: null,
      updatedAt: new Date('2026-08-01T00:00:00.000Z'),
    };
    const repository = makeRepository({
      findStats: vi.fn(async () => row),
      findGlobalRank: vi.fn(async () => undefined),
    });
    const service = new ScoringService(repository);

    const result = await service.getStats('student-1');

    expect(result.rank).toBeNull();
  });

  it('only ever reads the caller-supplied userId — never a second argument the caller does not control', async () => {
    const findStats = vi.fn(async () => undefined);
    const repository = makeRepository({ findStats });
    const service = new ScoringService(repository);

    await service.getStats('caller-only');

    expect(findStats).toHaveBeenCalledWith('caller-only');
    expect(findStats).toHaveBeenCalledOnce();
  });

  it('reads the rank lookup with the same caller-supplied userId — never another user id', async () => {
    const row: UserStatsRow = {
      userId: 'student-1',
      totalPoints: 5,
      testsAttempted: 1,
      testsPassed: 1,
      certificatesCount: 0,
      currentStreakDays: 0,
      longestStreakDays: 0,
      lastActiveDate: null,
      updatedAt: new Date('2026-08-01T00:00:00.000Z'),
    };
    const findGlobalRank = vi.fn(async () => 1);
    const repository = makeRepository({ findStats: vi.fn(async () => row), findGlobalRank });
    const service = new ScoringService(repository);

    await service.getStats('caller-only');

    expect(findGlobalRank).toHaveBeenCalledWith('caller-only');
    expect(findGlobalRank).toHaveBeenCalledOnce();
  });
});

function makePointEventRow(overrides: Partial<PointEventRow> = {}): PointEventRow {
  return {
    id: 'evt-1',
    userId: 'student-1',
    sourceType: 'test_attempt',
    sourceId: 'attempt-1',
    points: 10,
    reason: null,
    createdAt: new Date('2026-08-10T00:00:00.000Z'),
    ...overrides,
  };
}

describe('ScoringService.listPoints', () => {
  it('passes the caller id and requests limit+1 rows to detect hasMore', async () => {
    const listPointEvents = vi.fn(async () => [makePointEventRow()]);
    const repository = makeRepository({ listPointEvents });
    const service = new ScoringService(repository);

    await service.listPoints('student-1', { limit: 5 });

    expect(listPointEvents).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'student-1', limit: 6 }),
    );
  });

  it('maps rows to the point event shape and reports hasMore/nextCursor from the extra row', async () => {
    const rows = [
      makePointEventRow({ id: 'evt-2', createdAt: new Date('2026-08-11T00:00:00.000Z') }),
      makePointEventRow({ id: 'evt-1', createdAt: new Date('2026-08-10T00:00:00.000Z') }),
    ];
    const repository = makeRepository({ listPointEvents: vi.fn(async () => rows) });
    const service = new ScoringService(repository);

    const page = await service.listPoints('student-1', { limit: 1 });

    expect(page.data).toEqual([
      {
        id: 'evt-2',
        sourceType: 'test_attempt',
        sourceId: 'attempt-1',
        points: 10,
        reason: null,
        createdAt: '2026-08-11T00:00:00.000Z',
      },
    ]);
    expect(page.meta.hasMore).toBe(true);
    expect(page.meta.nextCursor).toBeDefined();
  });

  it('rejects a cursor that is not valid base64url JSON', async () => {
    const repository = makeRepository();
    const service = new ScoringService(repository);

    await expect(
      service.listPoints('student-1', { cursor: 'not-base64url json' }),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('rejects a cursor missing the expected createdAt/id fields', async () => {
    const repository = makeRepository();
    const service = new ScoringService(repository);
    const badCursor = encodeCursor({ somethingElse: true });

    await expect(service.listPoints('student-1', { cursor: badCursor })).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
    });
  });

  it('decodes a well-formed cursor and forwards it as the after filter', async () => {
    const listPointEvents = vi.fn(async () => []);
    const repository = makeRepository({ listPointEvents });
    const service = new ScoringService(repository);
    const cursor = encodeCursor({ createdAt: '2026-08-10T00:00:00.000Z', id: 'evt-1' });

    await service.listPoints('student-1', { cursor });

    expect(listPointEvents).toHaveBeenCalledWith(
      expect.objectContaining({
        after: { createdAt: new Date('2026-08-10T00:00:00.000Z'), id: 'evt-1' },
      }),
    );
  });
});
