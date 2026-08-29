import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { DbClient } from '../db/client';
import { BadgesService } from './badges.service';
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
    id: 'badge-1',
    slug: 'teachers-choice',
    kind: 'manual',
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

describe('BadgesService.awardBadgeManually', () => {
  let repository: BadgesRepository;
  let service: BadgesService;

  beforeEach(() => {
    repository = {
      findBadgeById: vi.fn(),
      userExists: vi.fn(),
      awardBadge: vi.fn(),
      awardBadgePoints: vi.fn().mockResolvedValue({ inserted: true }),
      listTranslationsForBadgeIds: vi.fn(),
    } as unknown as BadgesRepository;
    service = new BadgesService(fakeDbClient(), repository);
  });

  it('rejects awarding a kind=automatic badge with BADGE_NOT_MANUAL', async () => {
    vi.mocked(repository.findBadgeById).mockResolvedValue(badgeRow({ kind: 'automatic' }));

    await expect(
      service.awardBadgeManually('badge-1', 'user-1', 'teacher-1', undefined, 'en'),
    ).rejects.toMatchObject({ code: 'BADGE_NOT_MANUAL' });
    expect(repository.awardBadge).not.toHaveBeenCalled();
  });

  it('rejects awarding a badge with is_active=false with BADGE_INACTIVE (owner ruling 2026-08-29)', async () => {
    vi.mocked(repository.findBadgeById).mockResolvedValue(badgeRow({ isActive: false }));

    await expect(
      service.awardBadgeManually('badge-1', 'user-1', 'teacher-1', undefined, 'en'),
    ).rejects.toMatchObject({ code: 'BADGE_INACTIVE' });
    expect(repository.userExists).not.toHaveBeenCalled();
    expect(repository.awardBadge).not.toHaveBeenCalled();
  });

  it('rejects with BADGE_INACTIVE when the in-transaction re-read sees a badge deactivated after the pre-check passed', async () => {
    // The pre-check (before the transaction opens) sees an active badge; the
    // in-transaction re-read (see the doc comment on `awardBadgeManually`) sees a badge a
    // moderator deactivated in between — this pins that the re-read is what actually
    // stops the award, not just the pre-check, and that a domain error thrown INSIDE
    // `db.transaction` surfaces as the BADGE_INACTIVE code, not an unhandled 500.
    vi.mocked(repository.findBadgeById)
      .mockResolvedValueOnce(badgeRow({ isActive: true }))
      .mockResolvedValue(badgeRow({ isActive: false }));
    vi.mocked(repository.userExists).mockResolvedValue(true);

    await expect(
      service.awardBadgeManually('badge-1', 'user-1', 'teacher-1', undefined, 'en'),
    ).rejects.toMatchObject({ code: 'BADGE_INACTIVE' });
    expect(repository.awardBadge).not.toHaveBeenCalled();
    expect(repository.awardBadgePoints).not.toHaveBeenCalled();
  });

  it('rejects a missing badge with NOT_FOUND', async () => {
    vi.mocked(repository.findBadgeById).mockResolvedValue(undefined);

    await expect(
      service.awardBadgeManually('missing', 'user-1', 'teacher-1', undefined, 'en'),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('rejects a nonexistent target user with NOT_FOUND', async () => {
    vi.mocked(repository.findBadgeById).mockResolvedValue(badgeRow({}));
    vi.mocked(repository.userExists).mockResolvedValue(false);

    await expect(
      service.awardBadgeManually('badge-1', 'ghost-user', 'teacher-1', undefined, 'en'),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(repository.awardBadge).not.toHaveBeenCalled();
  });

  it('awards points ONLY when points_reward > 0 AND the insert actually inserted', async () => {
    vi.mocked(repository.findBadgeById).mockResolvedValue(badgeRow({ pointsReward: 30 }));
    vi.mocked(repository.userExists).mockResolvedValue(true);
    vi.mocked(repository.awardBadge).mockResolvedValue({
      row: {
        id: 'ub-1',
        userId: 'user-1',
        badgeId: 'badge-1',
        awardedBy: 'teacher-1',
        reason: 'well done',
        awardedAt: new Date('2026-08-28T00:00:00Z'),
      },
      inserted: true,
    });
    vi.mocked(repository.listTranslationsForBadgeIds).mockResolvedValue([
      translationRow('badge-1', 'en', "Teacher's Choice"),
    ]);

    const result = await service.awardBadgeManually(
      'badge-1',
      'user-1',
      'teacher-1',
      'well done',
      'en',
    );

    expect(result).toMatchObject({
      id: 'ub-1',
      slug: 'teachers-choice',
      name: "Teacher's Choice",
      awardedBy: 'teacher-1',
      reason: 'well done',
    });
    expect(repository.awardBadgePoints).toHaveBeenCalledWith(FAKE_TX, {
      userId: 'user-1',
      badgeId: 'badge-1',
      points: 30,
    });
  });

  it('a second award (already held) does not call awardBadgePoints, even with points_reward > 0', async () => {
    vi.mocked(repository.findBadgeById).mockResolvedValue(badgeRow({ pointsReward: 30 }));
    vi.mocked(repository.userExists).mockResolvedValue(true);
    vi.mocked(repository.awardBadge).mockResolvedValue({
      row: {
        id: 'ub-1',
        userId: 'user-1',
        badgeId: 'badge-1',
        awardedBy: 'teacher-1',
        reason: 'first reason',
        awardedAt: new Date('2026-08-28T00:00:00Z'),
      },
      inserted: false,
    });
    vi.mocked(repository.listTranslationsForBadgeIds).mockResolvedValue([
      translationRow('badge-1', 'en', "Teacher's Choice"),
    ]);

    const result = await service.awardBadgeManually(
      'badge-1',
      'user-1',
      'teacher-1',
      'second attempt',
      'en',
    );

    // Returns the ORIGINAL state, not the second call's reason.
    expect(result.reason).toBe('first reason');
    expect(repository.awardBadgePoints).not.toHaveBeenCalled();
  });

  /**
   * Isolates the `result.inserted && badge.pointsReward > 0` app-level gate itself
   * (reviewer MINOR-1). `point_events`'s `idempotent_award` constraint backstops a
   * DOUBLE points award at the SQL layer, so an integration test can't tell the gate
   * apart from the constraint — these two are unit tests against a mocked repository,
   * pinning that `BadgesService` never even ATTEMPTS the write when `awardBadge`
   * reports it did not insert.
   */
  describe('the awardBadgePoints app-level gate', () => {
    it('does NOT call awardBadgePoints when awardBadge reports inserted: false', async () => {
      vi.mocked(repository.findBadgeById).mockResolvedValue(badgeRow({ pointsReward: 30 }));
      vi.mocked(repository.userExists).mockResolvedValue(true);
      vi.mocked(repository.awardBadge).mockResolvedValue({
        row: {
          id: 'ub-1',
          userId: 'user-1',
          badgeId: 'badge-1',
          awardedBy: 'teacher-1',
          reason: 'already held',
          awardedAt: new Date('2026-08-28T00:00:00Z'),
        },
        inserted: false,
      });
      vi.mocked(repository.listTranslationsForBadgeIds).mockResolvedValue([
        translationRow('badge-1', 'en', "Teacher's Choice"),
      ]);

      await service.awardBadgeManually('badge-1', 'user-1', 'teacher-1', undefined, 'en');

      expect(repository.awardBadgePoints).not.toHaveBeenCalled();
    });

    it('DOES call awardBadgePoints when awardBadge reports inserted: true and pointsReward > 0', async () => {
      vi.mocked(repository.findBadgeById).mockResolvedValue(badgeRow({ pointsReward: 30 }));
      vi.mocked(repository.userExists).mockResolvedValue(true);
      vi.mocked(repository.awardBadge).mockResolvedValue({
        row: {
          id: 'ub-1',
          userId: 'user-1',
          badgeId: 'badge-1',
          awardedBy: 'teacher-1',
          reason: 'first award',
          awardedAt: new Date('2026-08-28T00:00:00Z'),
        },
        inserted: true,
      });
      vi.mocked(repository.listTranslationsForBadgeIds).mockResolvedValue([
        translationRow('badge-1', 'en', "Teacher's Choice"),
      ]);

      await service.awardBadgeManually('badge-1', 'user-1', 'teacher-1', undefined, 'en');

      expect(repository.awardBadgePoints).toHaveBeenCalledWith(FAKE_TX, {
        userId: 'user-1',
        badgeId: 'badge-1',
        points: 30,
      });
    });
  });
});
