import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { CreateBadgeRequest, PatchBadgeRequest } from '@knowhub/contracts';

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

/**
 * `POST`/`PATCH`/`DELETE /admin/badges` (Phase 7 badge-admin). Unit-level: the HTTP/auth
 * wiring and the full create-then-award-reflects-the-edit flow are covered by
 * `badges-admin.controller.integration.test.ts` against real Postgres; these tests isolate
 * the service-boundary guards themselves against a mocked repository — the same split
 * `awardBadgeManually`'s own unit tests above use.
 */
describe('BadgesService.createBadge / patchBadge / deleteBadge', () => {
  let repository: BadgesRepository;
  let service: BadgesService;

  function createInput(overrides: Partial<CreateBadgeRequest> = {}): CreateBadgeRequest {
    return {
      slug: 'new-badge',
      kind: 'manual',
      pointsReward: 10,
      translations: { en: { name: 'New Badge', description: 'desc' } },
      ...overrides,
    };
  }

  beforeEach(() => {
    repository = {
      findBadgeById: vi.fn(),
      insertBadge: vi.fn(),
      updateBadge: vi.fn(),
      upsertBadgeTranslation: vi.fn(),
      countUserBadgesForBadge: vi.fn(),
      deleteBadge: vi.fn(),
      listTranslationsForBadgeIds: vi
        .fn()
        .mockResolvedValue([
          { badgeId: 'badge-1', locale: 'en', name: 'New Badge', description: 'desc' },
        ]),
      isUniqueViolation: vi.fn().mockReturnValue(false),
      isForeignKeyViolation: vi.fn().mockReturnValue(false),
    } as unknown as BadgesRepository;
    service = new BadgesService(fakeDbClient(), repository);
  });

  describe('createBadge', () => {
    it('rejects a negative pointsReward with VALIDATION_FAILED before any insert (Phase 6 review carry-forward)', async () => {
      await expect(
        service.createBadge(createInput({ pointsReward: -1 }), 'en'),
      ).rejects.toMatchObject({
        code: 'VALIDATION_FAILED',
        details: { fields: [{ path: 'pointsReward', code: 'TOO_SMALL' }] },
      });
      expect(repository.insertBadge).not.toHaveBeenCalled();
    });

    it('rejects an empty translations object before any insert', async () => {
      await expect(
        service.createBadge(createInput({ translations: {} }), 'en'),
      ).rejects.toMatchObject({
        code: 'VALIDATION_FAILED',
        details: { fields: [{ path: 'translations', code: 'TRANSLATIONS_REQUIRED' }] },
      });
      expect(repository.insertBadge).not.toHaveBeenCalled();
    });

    it('maps a slug collision on insert to SLUG_TAKEN', async () => {
      vi.mocked(repository.insertBadge).mockRejectedValue(new Error('duplicate'));
      vi.mocked(repository.isUniqueViolation).mockReturnValue(true);

      await expect(service.createBadge(createInput(), 'en')).rejects.toMatchObject({
        code: 'SLUG_TAKEN',
      });
    });

    it('maps a bad iconMediaId (FK violation) on insert to NOT_FOUND', async () => {
      vi.mocked(repository.insertBadge).mockRejectedValue(new Error('fk violation'));
      vi.mocked(repository.isForeignKeyViolation).mockReturnValue(true);

      await expect(
        service.createBadge(createInput({ iconMediaId: 'ghost-media' }), 'en'),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });

    it('inserts a translation row for every locale present in the request, and only those', async () => {
      vi.mocked(repository.insertBadge).mockResolvedValue(badgeRow({ id: 'badge-1' }));

      await service.createBadge(
        createInput({
          translations: {
            en: { name: 'EN name', description: 'en desc' },
            ru: { name: 'RU name', description: 'ru desc' },
          },
        }),
        'en',
      );

      expect(repository.upsertBadgeTranslation).toHaveBeenCalledTimes(2);
      expect(repository.upsertBadgeTranslation).toHaveBeenCalledWith(
        expect.objectContaining({ badgeId: 'badge-1', locale: 'en', name: 'EN name' }),
      );
      expect(repository.upsertBadgeTranslation).toHaveBeenCalledWith(
        expect.objectContaining({ badgeId: 'badge-1', locale: 'ru', name: 'RU name' }),
      );
    });
  });

  describe('patchBadge', () => {
    function patchInput(overrides: Partial<PatchBadgeRequest> = {}): PatchBadgeRequest {
      return { ...overrides };
    }

    it('rejects a negative pointsReward with VALIDATION_FAILED before any update', async () => {
      vi.mocked(repository.findBadgeById).mockResolvedValue(badgeRow({}));

      await expect(
        service.patchBadge('badge-1', patchInput({ pointsReward: -5 }), 'en'),
      ).rejects.toMatchObject({
        code: 'VALIDATION_FAILED',
        details: { fields: [{ path: 'pointsReward', code: 'TOO_SMALL' }] },
      });
      expect(repository.updateBadge).not.toHaveBeenCalled();
    });

    it('rejects a missing badge with NOT_FOUND', async () => {
      vi.mocked(repository.findBadgeById).mockResolvedValue(undefined);

      await expect(service.patchBadge('missing', patchInput({}), 'en')).rejects.toMatchObject({
        code: 'NOT_FOUND',
      });
    });

    it('only upserts the locales the caller sent — never touches an omitted locale', async () => {
      vi.mocked(repository.findBadgeById).mockResolvedValue(badgeRow({ id: 'badge-1' }));
      vi.mocked(repository.updateBadge).mockResolvedValue(badgeRow({ id: 'badge-1' }));

      await service.patchBadge(
        'badge-1',
        patchInput({ translations: { ru: { name: 'RU only', description: 'ru desc' } } }),
        'en',
      );

      expect(repository.upsertBadgeTranslation).toHaveBeenCalledTimes(1);
      expect(repository.upsertBadgeTranslation).toHaveBeenCalledWith(
        expect.objectContaining({ badgeId: 'badge-1', locale: 'ru' }),
      );
    });

    it('an isActive-only patch does not call updateBadge with unrelated fields', async () => {
      vi.mocked(repository.findBadgeById).mockResolvedValue(badgeRow({ id: 'badge-1' }));
      vi.mocked(repository.updateBadge).mockResolvedValue(
        badgeRow({ id: 'badge-1', isActive: false }),
      );

      await service.patchBadge('badge-1', patchInput({ isActive: false }), 'en');

      expect(repository.updateBadge).toHaveBeenCalledWith('badge-1', { isActive: false });
    });
  });

  describe('deleteBadge', () => {
    it('rejects a missing badge with NOT_FOUND', async () => {
      vi.mocked(repository.findBadgeById).mockResolvedValue(undefined);

      await expect(service.deleteBadge('missing')).rejects.toMatchObject({ code: 'NOT_FOUND' });
      expect(repository.deleteBadge).not.toHaveBeenCalled();
    });

    it('rejects a badge with at least one holder with BADGE_IN_USE, and never deletes it — archive, never delete', async () => {
      vi.mocked(repository.findBadgeById).mockResolvedValue(badgeRow({ id: 'badge-1' }));
      vi.mocked(repository.countUserBadgesForBadge).mockResolvedValue(1);

      await expect(service.deleteBadge('badge-1')).rejects.toMatchObject({
        code: 'BADGE_IN_USE',
      });
      expect(repository.deleteBadge).not.toHaveBeenCalled();
    });

    it('deletes a badge with zero holders', async () => {
      vi.mocked(repository.findBadgeById).mockResolvedValue(badgeRow({ id: 'badge-1' }));
      vi.mocked(repository.countUserBadgesForBadge).mockResolvedValue(0);

      await service.deleteBadge('badge-1');

      expect(repository.deleteBadge).toHaveBeenCalledWith('badge-1');
    });
  });
});
