import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ErrorCode } from '@knowhub/contracts';

import type { AuditService } from '../audit/audit.service';
import { AuthzService } from '../auth/guards/authz.service';
import type { ModerationService } from '../moderation/moderation.service';
import { throwLibraryDomainError } from './library-domain.error';
import { LibraryRepository, type LibraryItemRow } from './library.repository';
import { LibraryService } from './library.service';

function fakeModeration(): ModerationService {
  return {
    approve: vi.fn(async () => ({}) as never),
    reject: vi.fn(async () => ({}) as never),
  } as unknown as ModerationService;
}

function fakeAudit(): AuditService {
  return { write: vi.fn(async () => undefined) } as unknown as AuditService;
}

describe('LibraryService', () => {
  const repository = {
    insertItemWithTranslations: vi.fn(),
    isUrlHashUniqueViolation: vi.fn(),
    listTranslations: vi.fn(),
  } as unknown as LibraryRepository;

  const authz = {
    satisfiesRoleRequirement: vi.fn(),
  } as unknown as AuthzService;

  const service = new LibraryService(repository, authz, fakeModeration(), fakeAudit());

  it('maps url_hash unique violations to DUPLICATE_LIBRARY_URL on create', async () => {
    vi.mocked(repository.insertItemWithTranslations).mockRejectedValue(new Error('dup'));
    vi.mocked(repository.isUrlHashUniqueViolation).mockReturnValue(true);

    await expect(
      service.createSubmission('teacher-id', {
        itemType: 'law',
        categoryId: '01927e1a-0000-7000-8000-000000000031',
        url: 'https://lex.uz/docs/1',
        translations: { uz: { title: 'Title', description: 'Desc' } },
      }),
    ).rejects.toMatchObject({ code: ErrorCode.DUPLICATE_LIBRARY_URL });
  });

  it('requires at least one translation on create', async () => {
    await expect(
      service.createSubmission('teacher-id', {
        itemType: 'law',
        categoryId: '01927e1a-0000-7000-8000-000000000031',
        url: 'https://lex.uz/docs/1',
        translations: {},
      }),
    ).rejects.toMatchObject({ code: ErrorCode.MISSING_TRANSLATION });
  });

  describe('patchItem', () => {
    const itemId = '01927e1a-0000-7000-8000-000000000099';
    const ownerId = 'teacher-id';
    const baseRow = {
      id: itemId,
      submittedBy: ownerId,
      categoryId: '01927e1a-0000-7000-8000-000000000031',
      itemType: 'law' as const,
      url: 'https://lex.uz/docs/1',
      urlHash: 'hash',
      sourceName: null,
      authorName: null,
      publishedYear: null,
      contentLocale: null,
      status: 'in_review' as const,
      lastCheckedAt: null,
      isReachable: null,
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
      updatedAt: new Date('2026-01-01T00:00:00.000Z'),
      deletedAt: null,
    };

    const patchRepository = {
      findItemById: vi.fn(),
      patchItemWithSearchOutbox: vi.fn(),
      listTranslations: vi.fn(),
      isUrlHashUniqueViolation: vi.fn(),
    } as unknown as LibraryRepository;

    const patchAuthz = {
      satisfiesRoleRequirement: vi.fn(),
    } as unknown as AuthzService;

    const patchModeration = fakeModeration();
    const patchAudit = fakeAudit();

    const patchService = new LibraryService(
      patchRepository,
      patchAuthz,
      patchModeration,
      patchAudit,
    );

    beforeEach(() => {
      vi.clearAllMocks();
      vi.mocked(patchRepository.findItemById).mockResolvedValue(baseRow);
      vi.mocked(patchRepository.listTranslations).mockResolvedValue([
        {
          libraryItemId: itemId,
          locale: 'uz',
          title: 'Title',
          description: 'Desc',
          titleNorm: null,
        },
      ]);
      vi.mocked(patchRepository.patchItemWithSearchOutbox).mockImplementation(
        async (_prior, patch) => ({
          ...baseRow,
          ...patch,
          updatedAt: new Date('2026-01-02T00:00:00.000Z'),
        }),
      );
    });

    it('denies status changes for teachers', async () => {
      vi.mocked(patchAuthz.satisfiesRoleRequirement).mockImplementation(async (_userId, role) => {
        return role === 'teacher';
      });

      await expect(
        patchService.patchItem(ownerId, itemId, { status: 'published' }, 'uz'),
      ).rejects.toMatchObject({ code: ErrorCode.ACCESS_DENIED });
      expect(patchRepository.patchItemWithSearchOutbox).not.toHaveBeenCalled();
    });

    it('routes a moderator publishing an in_review item through the moderation decide flow', async () => {
      vi.mocked(patchAuthz.satisfiesRoleRequirement).mockImplementation(async (_userId, role) => {
        return role === 'moderator';
      });

      await patchService.patchItem('mod-id', itemId, { status: 'published' }, 'uz');

      expect(patchModeration.approve).toHaveBeenCalledWith('mod-id', 'library_item', itemId);
      expect(patchAudit.write).toHaveBeenCalledWith(
        expect.objectContaining({
          actorId: 'mod-id',
          action: 'moderation.approve',
          targetType: 'moderation_decision',
          targetId: itemId,
        }),
      );
      // No other patch fields were sent — `status` is handled entirely by the moderation
      // decide flow above, so the plain field-update path has nothing left to write.
      expect(patchRepository.patchItemWithSearchOutbox).not.toHaveBeenCalled();
    });

    it('routes a moderator rejecting an in_review item through the moderation decide flow, with the reason', async () => {
      vi.mocked(patchAuthz.satisfiesRoleRequirement).mockImplementation(async (_userId, role) => {
        return role === 'moderator';
      });

      await patchService.patchItem(
        'mod-id',
        itemId,
        { status: 'rejected', reason: 'Broken source link' },
        'uz',
      );

      expect(patchModeration.reject).toHaveBeenCalledWith(
        'mod-id',
        'library_item',
        itemId,
        'rejected',
        'Broken source link',
      );
      expect(patchAudit.write).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'moderation.reject', targetId: itemId }),
      );
    });

    it('requires a reason when a moderator rejects an in_review item', async () => {
      vi.mocked(patchAuthz.satisfiesRoleRequirement).mockImplementation(async (_userId, role) => {
        return role === 'moderator';
      });

      await expect(
        patchService.patchItem('mod-id', itemId, { status: 'rejected' }, 'uz'),
      ).rejects.toMatchObject({ code: ErrorCode.VALIDATION_FAILED });
      expect(patchModeration.reject).not.toHaveBeenCalled();
    });

    // NIT-A fix (round 3): the field/translation write now runs BEFORE the moderation
    // decision, so a duplicate-URL 409 on the same PATCH body leaves the item `in_review`
    // — no `moderation_reviews` row, no notification, no audit-log entry. Before the fix,
    // the decision ran first and committed regardless of what the rest of the body did.
    it('a duplicate-URL failure on the same PATCH body leaves an in_review item undecided', async () => {
      vi.mocked(patchAuthz.satisfiesRoleRequirement).mockImplementation(async (_userId, role) => {
        return role === 'moderator';
      });
      vi.mocked(patchRepository.patchItemWithSearchOutbox).mockRejectedValue(new Error('dup'));
      vi.mocked(patchRepository.isUrlHashUniqueViolation).mockReturnValue(true);

      await expect(
        patchService.patchItem(
          'mod-id',
          itemId,
          { status: 'published', url: 'https://taken.example/dup' },
          'uz',
        ),
      ).rejects.toMatchObject({ code: ErrorCode.DUPLICATE_LIBRARY_URL });

      expect(patchModeration.approve).not.toHaveBeenCalled();
      expect(patchAudit.write).not.toHaveBeenCalled();
    });

    // Updated, not deleted (Opus review round 2, 2026-08-30) — this test used to pin
    // "any status other than in_review writes directly, no transition check at all",
    // which was the laundering hole itself. It now pins the SAME outcome for the ONE
    // transition that whitelist actually allows (`published --> archived`,
    // `isLegalDirectStatusTransition`'s own doc comment names both legal edges) — still a
    // direct write bypassing `decide()`, but only because this specific transition is not
    // one `decide()` ever owned in the first place (`03-ARCHITECTURE.md` § 2's diagram).
    it('a whitelisted transition (published --> archived) still writes directly, bypassing the moderation decide flow', async () => {
      vi.mocked(patchAuthz.satisfiesRoleRequirement).mockImplementation(async (_userId, role) => {
        return role === 'moderator';
      });
      vi.mocked(patchRepository.findItemById).mockResolvedValue({
        ...baseRow,
        status: 'published',
      });

      await patchService.patchItem('mod-id', itemId, { status: 'archived' }, 'uz');

      expect(patchModeration.approve).not.toHaveBeenCalled();
      expect(patchModeration.reject).not.toHaveBeenCalled();
      expect(patchRepository.patchItemWithSearchOutbox).toHaveBeenCalledWith(
        { ...baseRow, status: 'published' },
        { status: 'archived' },
        [],
      );
    });

    // The OTHER whitelisted edge — `archived --> published: restore`
    // (`03-ARCHITECTURE.md` § 2's diagram) — same direct-write posture, no `decide()`
    // call, no review row.
    it('the other whitelisted transition (archived --> published, restore) also writes directly', async () => {
      vi.mocked(patchAuthz.satisfiesRoleRequirement).mockImplementation(async (_userId, role) => {
        return role === 'moderator';
      });
      vi.mocked(patchRepository.findItemById).mockResolvedValue({
        ...baseRow,
        status: 'archived',
      });

      await patchService.patchItem('mod-id', itemId, { status: 'published' }, 'uz');

      expect(patchModeration.approve).not.toHaveBeenCalled();
      expect(patchModeration.reject).not.toHaveBeenCalled();
      expect(patchAudit.write).not.toHaveBeenCalled();
      expect(patchRepository.patchItemWithSearchOutbox).toHaveBeenCalledWith(
        { ...baseRow, status: 'archived' },
        { status: 'published' },
        [],
      );
    });

    /**
     * Owner ruling, 2026-08-30 — the laundering hole two reviewers found: before the
     * whitelist, this exact first PATCH (`in_review --> archived`) wrote directly with no
     * transition check at all, letting a self-authoring moderator skip `decide()`
     * entirely, then reach `archived --> published` (a legal direct write, the test
     * above) on the SECOND PATCH — ending with their own item published, no
     * `moderation_reviews` row ever written. Blocking the FIRST step (this test) closes
     * the hole at its actual source: `in_review --> archived` has no edge at all in
     * `03-ARCHITECTURE.md` § 2's diagram, so it was never a legal direct write in the
     * first place, laundering attempt or not — the fix does not need to know WHO is
     * PATCHing to close this, only that the transition itself is illegal.
     */
    it('blocks the laundering attempt at its first step: in_review --> archived is not a legal direct transition', async () => {
      vi.mocked(patchAuthz.satisfiesRoleRequirement).mockImplementation(async (_userId, role) => {
        return role === 'moderator';
      });
      vi.mocked(patchRepository.findItemById).mockResolvedValue({
        ...baseRow,
        status: 'in_review',
      });

      await expect(
        patchService.patchItem('mod-id', itemId, { status: 'archived' }, 'uz'),
      ).rejects.toMatchObject({
        code: ErrorCode.VALIDATION_FAILED,
        details: { fields: [{ path: 'status', code: 'INVALID_TRANSITION' }] },
      });
      expect(patchRepository.patchItemWithSearchOutbox).not.toHaveBeenCalled();
      expect(patchModeration.approve).not.toHaveBeenCalled();
      expect(patchModeration.reject).not.toHaveBeenCalled();
    });

    /**
     * Opus review round 3, MINOR — the two "blocks" tests above both send a status-only
     * body, so `patchItemWithSearchOutbox` not being called there is also explained by
     * `patch` staying `{}` (nothing else in the body to write) — vacuously true, not
     * proof the gate runs BEFORE a write that would otherwise have something to do. This
     * test adds a real field (`sourceName`) to the same illegal transition's body: if the
     * gate ran AFTER the field write instead of before, `patchItemWithSearchOutbox` WOULD
     * be called (with `sourceName` in the patch) even though the overall request still
     * fails on the transition check — pinning the actual "gate before write" ordering
     * directly, not by an accident of which fields happened to be in play.
     */
    it('blocks a status+field body from in_review: the field never writes either — the gate runs before ANY write, not just vacuously when the body has no other field', async () => {
      vi.mocked(patchAuthz.satisfiesRoleRequirement).mockImplementation(async (_userId, role) => {
        return role === 'moderator';
      });
      vi.mocked(patchRepository.findItemById).mockResolvedValue({
        ...baseRow,
        status: 'in_review',
      });

      await expect(
        patchService.patchItem('mod-id', itemId, { status: 'archived', sourceName: 'x' }, 'uz'),
      ).rejects.toMatchObject({
        code: ErrorCode.VALIDATION_FAILED,
        details: { fields: [{ path: 'status', code: 'INVALID_TRANSITION' }] },
      });
      expect(patchRepository.patchItemWithSearchOutbox).not.toHaveBeenCalled();
      expect(patchModeration.approve).not.toHaveBeenCalled();
      expect(patchModeration.reject).not.toHaveBeenCalled();
    });

    it('blocks an unlisted transition (rejected --> published) with the same INVALID_TRANSITION gate', async () => {
      vi.mocked(patchAuthz.satisfiesRoleRequirement).mockImplementation(async (_userId, role) => {
        return role === 'moderator';
      });
      vi.mocked(patchRepository.findItemById).mockResolvedValue({
        ...baseRow,
        status: 'rejected',
      });

      await expect(
        patchService.patchItem('mod-id', itemId, { status: 'published' }, 'uz'),
      ).rejects.toMatchObject({
        code: ErrorCode.VALIDATION_FAILED,
        details: { fields: [{ path: 'status', code: 'INVALID_TRANSITION' }] },
      });
      expect(patchRepository.patchItemWithSearchOutbox).not.toHaveBeenCalled();
    });
  });
});

describe('LibraryService#listMine', () => {
  function mineRow(overrides: Partial<LibraryItemRow> = {}): LibraryItemRow {
    return {
      id: '01927e1a-0000-7000-8000-000000000101',
      submittedBy: 'teacher-id',
      categoryId: '01927e1a-0000-7000-8000-000000000031',
      itemType: 'law',
      url: 'https://lex.uz/docs/1',
      urlHash: 'hash',
      sourceName: null,
      authorName: null,
      publishedYear: null,
      contentLocale: null,
      status: 'in_review',
      lastCheckedAt: null,
      isReachable: null,
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
      updatedAt: new Date('2026-01-01T00:00:00.000Z'),
      deletedAt: null,
      ...overrides,
    };
  }

  const mineRepository = {
    listItemsByOwnerPaginated: vi.fn(),
    listTranslationsForItemIds: vi.fn(),
    findLatestReviews: vi.fn(),
  } as unknown as LibraryRepository;

  const mineAuthz = { satisfiesRoleRequirement: vi.fn() } as unknown as AuthzService;
  const mineService = new LibraryService(
    mineRepository,
    mineAuthz,
    fakeModeration(),
    fakeAudit(),
  );

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('embeds status and a null latestReview for an item never yet decided', async () => {
    const row = mineRow();
    vi.mocked(mineRepository.listItemsByOwnerPaginated).mockResolvedValue([row]);
    vi.mocked(mineRepository.listTranslationsForItemIds).mockResolvedValue([
      { libraryItemId: row.id, locale: 'uz', title: 'Title', description: 'Desc', titleNorm: null },
    ]);
    vi.mocked(mineRepository.findLatestReviews).mockResolvedValue(new Map());

    const page = await mineService.listMine('teacher-id', {}, 'uz');

    expect(page.data).toHaveLength(1);
    expect(page.data[0]).toMatchObject({ id: row.id, status: 'in_review', latestReview: null });
  });

  it('embeds a non-null latestReview when the batched map has one for the row', async () => {
    const row = mineRow({ id: '01927e1a-0000-7000-8000-000000000102', status: 'rejected' });
    vi.mocked(mineRepository.listItemsByOwnerPaginated).mockResolvedValue([row]);
    vi.mocked(mineRepository.listTranslationsForItemIds).mockResolvedValue([
      { libraryItemId: row.id, locale: 'uz', title: 'Title', description: 'Desc', titleNorm: null },
    ]);
    vi.mocked(mineRepository.findLatestReviews).mockResolvedValue(
      new Map([
        [
          row.id,
          {
            decision: 'rejected',
            reason: 'Broken link',
            createdAt: new Date('2026-01-02T00:00:00.000Z'),
          },
        ],
      ]),
    );

    const page = await mineService.listMine('teacher-id', {}, 'uz');

    expect(page.data[0]?.latestReview).toEqual({
      decision: 'rejected',
      reason: 'Broken link',
      createdAt: '2026-01-02T00:00:00.000Z',
    });
  });

  /**
   * The batching contract itself (docs/05-API.md § Library, P7-T16b): one
   * `findLatestReviews` call for the whole page, never one per row. A per-row N+1
   * regression would call it once per item in `rows`; this proves the call count stays 1
   * regardless of how many rows the page has.
   */
  it('calls repository.findLatestReviews exactly once for a multi-row page — never N+1', async () => {
    const rowA = mineRow({ id: '01927e1a-0000-7000-8000-000000000103' });
    const rowB = mineRow({
      id: '01927e1a-0000-7000-8000-000000000104',
      createdAt: new Date('2025-12-31T00:00:00.000Z'),
    });
    vi.mocked(mineRepository.listItemsByOwnerPaginated).mockResolvedValue([rowA, rowB]);
    vi.mocked(mineRepository.listTranslationsForItemIds).mockResolvedValue([
      { libraryItemId: rowA.id, locale: 'uz', title: 'A', description: 'Desc A', titleNorm: null },
      { libraryItemId: rowB.id, locale: 'uz', title: 'B', description: 'Desc B', titleNorm: null },
    ]);
    vi.mocked(mineRepository.findLatestReviews).mockResolvedValue(new Map());

    await mineService.listMine('teacher-id', {}, 'uz');

    expect(mineRepository.findLatestReviews).toHaveBeenCalledTimes(1);
    expect(mineRepository.findLatestReviews).toHaveBeenCalledWith([rowA.id, rowB.id]);
  });
});

describe('throwLibraryDomainError', () => {
  it('throws duck-typed domain errors', () => {
    expect(() => throwLibraryDomainError(ErrorCode.NOT_FOUND)).toThrowError(
      expect.objectContaining({ code: ErrorCode.NOT_FOUND }),
    );
  });
});
