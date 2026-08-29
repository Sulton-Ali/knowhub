import { describe, expect, it } from 'vitest';

import {
  leaderboardEntrySchema,
  leaderboardQuerySchema,
  leaderboardResponseSchema,
  meBadgesResponseSchema,
  meStatsResponseSchema,
  mePointsResponseSchema,
  pointEventSchema,
  userBadgeSchema,
} from '../src/index.js';

const userId = 'usr_01927e1a0000700080000000001a';
const pointEventId = '01927e1a-0000-7000-8000-000000000020';
const attemptId = '01927e1a-0000-7000-8000-000000000021';
const badgeId = '01927e1a-0000-7000-8000-000000000022';

describe('meStatsResponseSchema', () => {
  const validStats = {
    totalPoints: 120,
    testsAttempted: 8,
    testsPassed: 5,
    certificatesCount: 2,
    currentStreakDays: 3,
    longestStreakDays: 10,
    lastActiveDate: '2026-08-27',
    rank: 4,
    updatedAt: '2026-08-27T10:00:00Z',
  };

  it('parses a populated user_stats row', () => {
    const parsed = meStatsResponseSchema.safeParse(validStats);
    expect(parsed.success).toBe(true);
  });

  it('accepts lastActiveDate: null for a user who has never been active', () => {
    const parsed = meStatsResponseSchema.safeParse({ ...validStats, lastActiveDate: null });
    expect(parsed.success).toBe(true);
  });

  it('accepts a negative totalPoints — the ledger is signed and penalty rows can drive the sum below zero (owner ruling, 2026-08-29)', () => {
    const parsed = meStatsResponseSchema.safeParse({ ...validStats, totalPoints: -5 });
    expect(parsed.success).toBe(true);
  });

  it('rejects a non-integer totalPoints', () => {
    const parsed = meStatsResponseSchema.safeParse({ ...validStats, totalPoints: 1.5 });
    expect(parsed.success).toBe(false);
  });

  it('accepts rank: null for a caller with no leaderboard_entries row yet', () => {
    const parsed = meStatsResponseSchema.safeParse({ ...validStats, rank: null });
    expect(parsed.success).toBe(true);
  });

  it('rejects rank: 0 — ranks are 1-based, same as leaderboardEntrySchema.rank', () => {
    const parsed = meStatsResponseSchema.safeParse({ ...validStats, rank: 0 });
    expect(parsed.success).toBe(false);
  });

  it('rejects a negative rank', () => {
    const parsed = meStatsResponseSchema.safeParse({ ...validStats, rank: -1 });
    expect(parsed.success).toBe(false);
  });
});

describe('pointEventSchema and mePointsResponseSchema', () => {
  const validEvent = {
    id: pointEventId,
    sourceType: 'test_attempt' as const,
    sourceId: attemptId,
    points: 10,
    reason: null,
    createdAt: '2026-08-27T10:00:00Z',
  };

  it('parses a passing-attempt award row', () => {
    const parsed = pointEventSchema.safeParse(validEvent);
    expect(parsed.success).toBe(true);
  });

  it('accepts negative points — a penalty row, not a subtraction elsewhere', () => {
    const parsed = pointEventSchema.safeParse({
      ...validEvent,
      sourceType: 'penalty' as const,
      sourceId: null,
      points: -5,
      reason: 'manual correction',
    });
    expect(parsed.success).toBe(true);
  });

  it('rejects an unrecognised sourceType', () => {
    const parsed = pointEventSchema.safeParse({ ...validEvent, sourceType: 'bonus' });
    expect(parsed.success).toBe(false);
  });

  it('parses the standard collection envelope for GET /me/points', () => {
    const parsed = mePointsResponseSchema.safeParse({
      data: [validEvent],
      meta: { hasMore: false },
    });
    expect(parsed.success).toBe(true);
  });
});

describe('userBadgeSchema and meBadgesResponseSchema', () => {
  const validBadge = {
    id: badgeId,
    slug: 'five-tests-passed',
    kind: 'automatic' as const,
    iconMediaId: null,
    pointsReward: 25,
    locale: 'uz' as const,
    translationFallback: false,
    name: 'Besh testdan o‘tdi',
    description: 'Beshta testni muvaffaqiyatli topshirdi.',
    awardedAt: '2026-08-27T10:00:00Z',
    reason: null,
  };

  it('parses an automatic badge with resolved-locale name/description', () => {
    const parsed = userBadgeSchema.safeParse(validBadge);
    expect(parsed.success).toBe(true);
  });

  it('parses a manual badge carrying a moderator-supplied reason', () => {
    const parsed = userBadgeSchema.safeParse({
      ...validBadge,
      kind: 'manual' as const,
      reason: 'Outstanding contribution to the study group',
    });
    expect(parsed.success).toBe(true);
  });

  it('accepts translationFallback: true — requested locale unavailable, another served', () => {
    const parsed = userBadgeSchema.safeParse({ ...validBadge, translationFallback: true });
    expect(parsed.success).toBe(true);
  });

  it('strips an internal rule field if present — not part of the earned-badge read shape', () => {
    const parsed = userBadgeSchema.safeParse({
      ...validBadge,
      rule: { type: 'tests_passed_in_category', count: 5 },
    });
    expect(parsed.success).toBe(true);
    expect(parsed.data && 'rule' in parsed.data).toBe(false);
  });

  it('parses the standard collection envelope for GET /me/badges', () => {
    const parsed = meBadgesResponseSchema.safeParse({
      data: [validBadge],
      meta: { hasMore: false },
    });
    expect(parsed.success).toBe(true);
  });
});

describe('leaderboardQuerySchema', () => {
  it('accepts scope: global with no scopeId', () => {
    const parsed = leaderboardQuerySchema.safeParse({ scope: 'global', period: 'all_time' });
    expect(parsed.success).toBe(true);
  });

  it('accepts scope: category with a scopeId', () => {
    const parsed = leaderboardQuerySchema.safeParse({
      scope: 'category',
      scopeId: badgeId,
      period: 'monthly',
    });
    expect(parsed.success).toBe(true);
  });

  it('rejects scope: category without a scopeId', () => {
    const parsed = leaderboardQuerySchema.safeParse({ scope: 'category', period: 'monthly' });
    expect(parsed.success).toBe(false);
  });

  it('rejects scope: teacher without a scopeId', () => {
    const parsed = leaderboardQuerySchema.safeParse({ scope: 'teacher', period: 'weekly' });
    expect(parsed.success).toBe(false);
  });

  it('rejects an unrecognised scope', () => {
    const parsed = leaderboardQuerySchema.safeParse({ scope: 'friends', period: 'weekly' });
    expect(parsed.success).toBe(false);
  });

  it('rejects a stray scopeId on scope: global — strictObject, not stripped', () => {
    const parsed = leaderboardQuerySchema.safeParse({
      scope: 'global',
      period: 'all_time',
      scopeId: badgeId,
    });
    expect(parsed.success).toBe(false);
  });
});

describe('leaderboardEntrySchema and leaderboardResponseSchema', () => {
  const validEntry = {
    userId,
    displayName: 'Aziza Karimova',
    rank: 1,
    points: 340,
    computedAt: '2026-08-27T00:00:00Z',
  };

  it('parses a leaderboard_entries row', () => {
    const parsed = leaderboardEntrySchema.safeParse(validEntry);
    expect(parsed.success).toBe(true);
  });

  it('rejects rank: 0 — ranks are 1-based', () => {
    const parsed = leaderboardEntrySchema.safeParse({ ...validEntry, rank: 0 });
    expect(parsed.success).toBe(false);
  });

  it('accepts a negative points value — a scope×period board can rank a net-penalised user', () => {
    const parsed = leaderboardEntrySchema.safeParse({ ...validEntry, points: -3 });
    expect(parsed.success).toBe(true);
  });

  it('rejects a row missing displayName — it is hydrated at read time, never optional', () => {
    const withoutDisplayName: Record<string, unknown> = { ...validEntry };
    delete withoutDisplayName['displayName'];
    const parsed = leaderboardEntrySchema.safeParse(withoutDisplayName);
    expect(parsed.success).toBe(false);
  });

  it('parses the standard collection envelope for GET /leaderboard', () => {
    const parsed = leaderboardResponseSchema.safeParse({
      data: [validEntry],
      meta: { hasMore: false },
    });
    expect(parsed.success).toBe(true);
  });
});
