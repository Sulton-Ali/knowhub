import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { DbClient } from '../db/client';
import { BadgesEvaluationService } from './badges-evaluation.service';
import type { BadgeRow, BadgesRepository, BadgeTranslationRow } from './badges.repository';

const FAKE_TX = { marker: 'tx' } as never;

function fakeDbClient(): DbClient {
  return {
    db: {
      transaction: async (callback: (tx: unknown) => Promise<unknown>) => callback(FAKE_TX),
    },
  } as unknown as DbClient;
}

function badgeRow(overrides: Partial<BadgeRow>): BadgeRow {
  return {
    id: overrides.id ?? 'badge-1',
    slug: overrides.slug ?? 'badge-slug',
    kind: 'automatic',
    iconMediaId: null,
    rule: null,
    pointsReward: 0,
    isActive: true,
    ...overrides,
  };
}

function translationRow(
  badgeId: string,
  locale: 'uz' | 'ru' | 'en',
  name: string,
): BadgeTranslationRow {
  return { badgeId, locale, name, description: `${name} description` };
}

describe('BadgesEvaluationService.evaluateBadgesForUser', () => {
  let repository: BadgesRepository;
  let service: BadgesEvaluationService;

  beforeEach(() => {
    repository = {
      listActiveAutomaticBadges: vi.fn(),
      listHeldBadgeIds: vi.fn().mockResolvedValue(new Set()),
      countDistinctPassedTests: vi.fn(),
      countDistinctPassedTestsInCategory: vi.fn(),
      sumTotalPoints: vi.fn(),
      hasPerfectScoreAttempt: vi.fn(),
      awardBadge: vi.fn(),
      awardBadgePoints: vi.fn().mockResolvedValue({ inserted: true }),
      listTranslationsForBadgeIds: vi.fn(),
    } as unknown as BadgesRepository;
    service = new BadgesEvaluationService(fakeDbClient(), repository);
  });

  it('does not award below the exact threshold, and awards AT the threshold', async () => {
    const badge = badgeRow({
      id: 'five-passed',
      slug: 'five-passed',
      rule: { type: 'tests_passed', count: 5 },
    });
    vi.mocked(repository.listActiveAutomaticBadges).mockResolvedValue([badge]);
    vi.mocked(repository.countDistinctPassedTests).mockResolvedValue(4);

    const belowThreshold = await service.evaluateBadgesForUser('user-1', 'en');
    expect(belowThreshold).toEqual([]);
    expect(repository.awardBadge).not.toHaveBeenCalled();

    vi.mocked(repository.countDistinctPassedTests).mockResolvedValue(5);
    vi.mocked(repository.awardBadge).mockResolvedValue({
      row: {
        id: 'ub-1',
        userId: 'user-1',
        badgeId: 'five-passed',
        awardedBy: null,
        reason: null,
        awardedAt: new Date('2026-08-28T00:00:00Z'),
      },
      inserted: true,
    });
    vi.mocked(repository.listTranslationsForBadgeIds).mockResolvedValue([
      translationRow('five-passed', 'en', 'Five Down'),
    ]);

    const atThreshold = await service.evaluateBadgesForUser('user-1', 'en');
    expect(atThreshold).toEqual([{ slug: 'five-passed', name: 'Five Down' }]);
  });

  it('skips a rule=NULL automatic badge and an unknown-rule-type badge, still processing the rest', async () => {
    const nullRuleBadge = badgeRow({ id: 'b-null', slug: 'b-null', rule: null });
    const unknownRuleBadge = badgeRow({
      id: 'b-unknown',
      slug: 'b-unknown',
      rule: { type: 'something_else' },
    });
    const goodBadge = badgeRow({
      id: 'b-good',
      slug: 'b-good',
      rule: { type: 'perfect_score' },
    });
    vi.mocked(repository.listActiveAutomaticBadges).mockResolvedValue([
      nullRuleBadge,
      unknownRuleBadge,
      goodBadge,
    ]);
    vi.mocked(repository.hasPerfectScoreAttempt).mockResolvedValue(true);
    vi.mocked(repository.awardBadge).mockResolvedValue({
      row: {
        id: 'ub-good',
        userId: 'user-1',
        badgeId: 'b-good',
        awardedBy: null,
        reason: null,
        awardedAt: new Date('2026-08-28T00:00:00Z'),
      },
      inserted: true,
    });
    vi.mocked(repository.listTranslationsForBadgeIds).mockResolvedValue([
      translationRow('b-good', 'en', 'Good Badge'),
    ]);

    const result = await service.evaluateBadgesForUser('user-1', 'en');

    expect(result).toEqual([{ slug: 'b-good', name: 'Good Badge' }]);
    // Only the valid, condition-met badge ever reaches an award call.
    expect(repository.awardBadge).toHaveBeenCalledTimes(1);
    expect(vi.mocked(repository.awardBadge).mock.calls[0]?.[1]).toMatchObject({
      badgeId: 'b-good',
    });
  });

  it('awards points ONLY when the user_badges insert actually inserted', async () => {
    const badge = badgeRow({
      id: 'points-badge',
      slug: 'points-badge',
      rule: { type: 'total_points', points: 100 },
      pointsReward: 25,
    });
    vi.mocked(repository.listActiveAutomaticBadges).mockResolvedValue([badge]);
    vi.mocked(repository.sumTotalPoints).mockResolvedValue(150);
    vi.mocked(repository.awardBadge).mockResolvedValue({
      row: {
        id: 'ub-1',
        userId: 'user-1',
        badgeId: 'points-badge',
        awardedBy: null,
        reason: null,
        awardedAt: new Date('2026-08-28T00:00:00Z'),
      },
      inserted: false, // already held — a re-evaluation
    });

    const result = await service.evaluateBadgesForUser('user-1', 'en');

    expect(result).toEqual([]); // not newly awarded
    expect(repository.awardBadgePoints).not.toHaveBeenCalled();
  });

  it('memoises each metric read once WITHIN A PASS, even when several badges share the same rule type', async () => {
    const fivePassed = badgeRow({
      id: 'five',
      slug: 'five',
      rule: { type: 'tests_passed', count: 5 },
    });
    const twentyFivePassed = badgeRow({
      id: 'twentyfive',
      slug: 'twentyfive',
      rule: { type: 'tests_passed', count: 25 },
    });
    vi.mocked(repository.listActiveAutomaticBadges).mockResolvedValue([
      fivePassed,
      twentyFivePassed,
    ]);
    // Both conditions are met by the SAME read (30 >= 25 >= 5), so both badges resolve in
    // ONE pass — no fixpoint re-pass is needed here, and the metric is read once.
    vi.mocked(repository.countDistinctPassedTests).mockResolvedValue(30);
    vi.mocked(repository.awardBadge).mockImplementation(async (_tx, input) => ({
      row: {
        id: `ub-${input.badgeId}`,
        userId: input.userId,
        badgeId: input.badgeId,
        awardedBy: null,
        reason: null,
        awardedAt: new Date('2026-08-28T00:00:00Z'),
      },
      inserted: true,
    }));
    vi.mocked(repository.listTranslationsForBadgeIds).mockResolvedValue([
      translationRow('five', 'en', 'Five'),
      translationRow('twentyfive', 'en', 'Twenty Five'),
    ]);

    await service.evaluateBadgesForUser('user-1', 'en');

    expect(repository.countDistinctPassedTests).toHaveBeenCalledTimes(1);
  });

  /**
   * The FIXPOINT pin at the unit level (Opus reviewer finding, owner ruling
   * 2026-08-29). `totalPointsBadge` is placed FIRST in the candidate list — the worst
   * case for a single-pass evaluator, since it depends on `testsPassedBadge`'s award
   * (listed SECOND) landing first. `sumTotalPoints` returns 85 on its first read (pass
   * 1, before `testsPassedBadge` has been awarded) and 110 on every read after (pass 2,
   * once its +25 has landed) — modelling the ledger write `awardBadgePoints` makes
   * mid-call. Both badges must appear in the SAME `evaluateBadgesForUser` call.
   *
   * Mutation proof (report): collapsing the fixpoint `for (;;)` loop in
   * `evaluateBadgesForUser` to a single pass (return after the first inner `for`
   * loop) makes `sumTotalPoints` resolve only once — at 85 — so `totalPointsBadge`
   * never gets re-checked and this test's named assertion fails.
   */
  it('fixpoint: a badge chained on a DIFFERENT badge award lands in the SAME call, regardless of candidate order', async () => {
    const totalPointsBadge = badgeRow({
      id: 'total-points',
      slug: 'aaa-total-points',
      rule: { type: 'total_points', points: 100 },
      pointsReward: 15,
    });
    const testsPassedBadge = badgeRow({
      id: 'tests-passed',
      slug: 'zzz-tests-passed',
      rule: { type: 'tests_passed', count: 5 },
      pointsReward: 25,
    });
    vi.mocked(repository.listActiveAutomaticBadges).mockResolvedValue([
      totalPointsBadge,
      testsPassedBadge,
    ]);
    vi.mocked(repository.countDistinctPassedTests).mockResolvedValue(5);
    vi.mocked(repository.sumTotalPoints).mockResolvedValueOnce(85).mockResolvedValue(110);
    vi.mocked(repository.awardBadge).mockImplementation(async (_tx, input) => ({
      row: {
        id: `ub-${input.badgeId}`,
        userId: input.userId,
        badgeId: input.badgeId,
        awardedBy: null,
        reason: null,
        awardedAt: new Date('2026-08-28T00:00:00Z'),
      },
      inserted: true,
    }));
    vi.mocked(repository.listTranslationsForBadgeIds).mockResolvedValue([
      translationRow('total-points', 'en', 'Century'),
      translationRow('tests-passed', 'en', 'Five Down'),
    ]);

    const result = await service.evaluateBadgesForUser('user-1', 'en');

    const slugs = result.map((b) => b.slug).sort();
    expect(slugs, 'both the trigger and the chained badge are awarded in ONE call').toEqual([
      'aaa-total-points',
      'zzz-tests-passed',
    ]);
  });
});
