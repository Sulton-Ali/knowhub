import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ErrorCode } from '@knowhub/contracts';

import type { AuditService } from '../audit/audit.service';
import type { AuthzService } from '../auth/guards/authz.service';
import type { MediaRepository } from '../media/media.repository';
import type { ModerationService } from '../moderation/moderation.service';
import type { LearningPathItemRow, LearningPathRow } from './paths.repository';
import { PathsRepository } from './paths.repository';
import { PathsService } from './paths.service';

function fakeModeration(): ModerationService {
  return {
    approve: vi.fn(async () => ({}) as never),
    reject: vi.fn(async () => ({}) as never),
  } as unknown as ModerationService;
}

function fakeAudit(): AuditService {
  return { write: vi.fn(async () => undefined) } as unknown as AuditService;
}

function fakeMedia(): MediaRepository {
  return { findAssetById: vi.fn() } as unknown as MediaRepository;
}

const pathId = '01927e1a-0000-7000-8000-000000000101';
const ownerId = 'teacher-1';
const categoryId = '01927e1a-0000-7000-8000-000000000031';

const baseRow: LearningPathRow = {
  id: pathId,
  authorId: ownerId,
  categoryId,
  status: 'draft',
  coverMediaId: null,
  accessLevel: 'public',
  publishedAt: null,
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
  deletedAt: null,
};

describe('PathsService', () => {
  describe('createPath', () => {
    const repository = {
      isUniqueViolation: vi.fn(),
      insertPathWithTranslations: vi.fn(),
      listTranslations: vi.fn(),
    } as unknown as PathsRepository;

    const authz = { satisfiesRoleRequirement: vi.fn() } as unknown as AuthzService;
    const service = new PathsService(repository, authz, fakeMedia(), fakeModeration(), fakeAudit());

    beforeEach(() => {
      vi.clearAllMocks();
    });

    it('maps a slug unique violation to SLUG_TAKEN', async () => {
      vi.mocked(repository.insertPathWithTranslations).mockRejectedValue(new Error('dup'));
      vi.mocked(repository.isUniqueViolation).mockReturnValue(true);

      await expect(
        service.createPath(ownerId, {
          categoryId,
          accessLevel: 'public',
          translations: [{ locale: 'uz', title: 'Path 1', slug: 'path-1' }],
        }),
      ).rejects.toMatchObject({ code: ErrorCode.SLUG_TAKEN });
    });

    it('rejects duplicate locales in the same translations array', async () => {
      await expect(
        service.createPath(ownerId, {
          categoryId,
          accessLevel: 'public',
          translations: [
            { locale: 'uz', title: 'Path 1' },
            { locale: 'uz', title: 'Path 1 duplicate' },
          ],
        }),
      ).rejects.toMatchObject({ code: ErrorCode.VALIDATION_FAILED });
      expect(repository.insertPathWithTranslations).not.toHaveBeenCalled();
    });
  });

  describe('patchPath', () => {
    const repository = {
      findPathById: vi.fn(),
      listTranslations: vi.fn(),
      patchPathWithTranslations: vi.fn(),
      isUniqueViolation: vi.fn(),
    } as unknown as PathsRepository;

    const authz = { satisfiesRoleRequirement: vi.fn() } as unknown as AuthzService;
    const moderation = fakeModeration();
    const audit = fakeAudit();
    const service = new PathsService(repository, authz, fakeMedia(), moderation, audit);

    beforeEach(() => {
      vi.clearAllMocks();
      vi.mocked(repository.findPathById).mockResolvedValue(baseRow);
      vi.mocked(repository.listTranslations).mockResolvedValue([
        { pathId, locale: 'uz', title: 'Title', slug: 'title', description: null },
      ]);
      vi.mocked(repository.patchPathWithTranslations).mockImplementation(
        async (_id, patch) => ({ ...baseRow, ...patch }) as LearningPathRow,
      );
    });

    it('denies a caller with neither teacher nor moderator role', async () => {
      vi.mocked(authz.satisfiesRoleRequirement).mockResolvedValue(false);

      await expect(
        service.patchPath('stranger', pathId, { status: 'in_review' }),
      ).rejects.toMatchObject({ code: ErrorCode.ACCESS_DENIED });
    });

    it('denies a teacher who does not own the path', async () => {
      vi.mocked(authz.satisfiesRoleRequirement).mockImplementation(async (_userId, role) => {
        return role === 'teacher';
      });

      await expect(
        service.patchPath('other-teacher', pathId, { categoryId }),
      ).rejects.toMatchObject({ code: ErrorCode.NOT_OWNER });
    });

    it('lets the owning teacher submit a draft path (draft -> in_review)', async () => {
      vi.mocked(authz.satisfiesRoleRequirement).mockImplementation(async (_userId, role) => {
        return role === 'teacher';
      });

      await service.patchPath(ownerId, pathId, { status: 'in_review' });

      expect(repository.patchPathWithTranslations).toHaveBeenCalledWith(
        pathId,
        { status: 'in_review' },
        [],
      );
    });

    it('rejects a teacher submitting a path that is not draft/rejected', async () => {
      vi.mocked(authz.satisfiesRoleRequirement).mockImplementation(async (_userId, role) => {
        return role === 'teacher';
      });
      vi.mocked(repository.findPathById).mockResolvedValue({ ...baseRow, status: 'in_review' });

      await expect(
        service.patchPath(ownerId, pathId, { status: 'in_review' }),
      ).rejects.toMatchObject({ code: ErrorCode.VALIDATION_FAILED });
      expect(repository.patchPathWithTranslations).not.toHaveBeenCalled();
    });

    it('reopens a rejected path to draft on an ordinary teacher edit', async () => {
      vi.mocked(authz.satisfiesRoleRequirement).mockImplementation(async (_userId, role) => {
        return role === 'teacher';
      });
      vi.mocked(repository.findPathById).mockResolvedValue({ ...baseRow, status: 'rejected' });

      await service.patchPath(ownerId, pathId, { categoryId });

      expect(repository.patchPathWithTranslations).toHaveBeenCalledWith(
        pathId,
        { status: 'draft', categoryId },
        [],
      );
    });

    it('reopens and resubmits a rejected path in one PATCH when status: in_review is requested', async () => {
      vi.mocked(authz.satisfiesRoleRequirement).mockImplementation(async (_userId, role) => {
        return role === 'teacher';
      });
      vi.mocked(repository.findPathById).mockResolvedValue({ ...baseRow, status: 'rejected' });

      await service.patchPath(ownerId, pathId, { status: 'in_review' });

      expect(repository.patchPathWithTranslations).toHaveBeenCalledWith(
        pathId,
        { status: 'in_review' },
        [],
      );
    });

    it('routes a moderator approving an in_review path through the moderation decide flow', async () => {
      vi.mocked(authz.satisfiesRoleRequirement).mockImplementation(async (_userId, role) => {
        return role === 'moderator';
      });
      vi.mocked(repository.findPathById).mockResolvedValue({ ...baseRow, status: 'in_review' });

      await service.patchPath('mod-1', pathId, { status: 'published' });

      expect(moderation.approve).toHaveBeenCalledWith('mod-1', 'path', pathId);
      expect(audit.write).toHaveBeenCalledWith(
        expect.objectContaining({
          actorId: 'mod-1',
          action: 'moderation.approve',
          targetType: 'moderation_decision',
          targetId: pathId,
        }),
      );
      // No other status write happened directly — `status` is handled entirely by the
      // moderation decide flow, not written to `patch.status` in the same call.
      expect(repository.patchPathWithTranslations).not.toHaveBeenCalled();
    });

    it('rejects a moderator PATCHing status: rejected — no `reason` field to carry it, use POST /moderation/path/{id}/reject', async () => {
      vi.mocked(authz.satisfiesRoleRequirement).mockImplementation(async (_userId, role) => {
        return role === 'moderator';
      });
      vi.mocked(repository.findPathById).mockResolvedValue({ ...baseRow, status: 'in_review' });

      await expect(
        service.patchPath('mod-1', pathId, { status: 'rejected' }),
      ).rejects.toMatchObject({ code: ErrorCode.VALIDATION_FAILED });
      expect(moderation.reject).not.toHaveBeenCalled();
    });

    // Isolated from the general draft/rejected editable gate on purpose: `row.status` here
    // is `draft`, which the editable gate alone would happily allow through — this proves
    // the role/value guard on `body.status` specifically, not the editable gate, catches an
    // illegal direct status write. Without the role/value guard, this request would
    // silently fall through to the submit branch and write `status: 'in_review'` instead of
    // rejecting the caller's actual (illegal) request — a teacher asking to publish their
    // own draft would be silently downgraded to a submit rather than told no.
    it('rejects a teacher setting status directly to anything other than in_review', async () => {
      vi.mocked(authz.satisfiesRoleRequirement).mockImplementation(async (_userId, role) => {
        return role === 'teacher';
      });
      vi.mocked(repository.findPathById).mockResolvedValue({ ...baseRow, status: 'draft' });

      await expect(
        service.patchPath(ownerId, pathId, { status: 'published' }),
      ).rejects.toMatchObject({ code: ErrorCode.VALIDATION_FAILED });
      expect(repository.patchPathWithTranslations).not.toHaveBeenCalled();
    });

    it('rejects a moderator approving a path that is not in_review', async () => {
      vi.mocked(authz.satisfiesRoleRequirement).mockImplementation(async (_userId, role) => {
        return role === 'moderator';
      });
      vi.mocked(repository.findPathById).mockResolvedValue({ ...baseRow, status: 'draft' });

      await expect(
        service.patchPath('mod-1', pathId, { status: 'published' }),
      ).rejects.toMatchObject({ code: ErrorCode.VALIDATION_FAILED });
      expect(moderation.approve).not.toHaveBeenCalled();
    });
  });

  describe('replaceItems', () => {
    const repository = {
      findPathById: vi.fn(),
      filterExistingContentIds: vi.fn(),
      filterExistingTestIds: vi.fn(),
      replaceItems: vi.fn(),
      patchPathWithTranslations: vi.fn(),
      listItems: vi.fn(),
      listContentTitles: vi.fn(),
      listTestTitles: vi.fn(),
    } as unknown as PathsRepository;

    const authz = { satisfiesRoleRequirement: vi.fn() } as unknown as AuthzService;
    const service = new PathsService(repository, authz, fakeMedia(), fakeModeration(), fakeAudit());

    const contentId = '01927e1a-0000-7000-8000-000000000201';

    beforeEach(() => {
      vi.clearAllMocks();
      vi.mocked(repository.findPathById).mockResolvedValue(baseRow);
      vi.mocked(repository.filterExistingContentIds).mockResolvedValue(new Set([contentId]));
      vi.mocked(repository.filterExistingTestIds).mockResolvedValue(new Set());
      vi.mocked(repository.listItems).mockResolvedValue([]);
      vi.mocked(repository.listContentTitles).mockResolvedValue([]);
      vi.mocked(repository.listTestTitles).mockResolvedValue([]);
    });

    it('rejects a non-owner', async () => {
      await expect(
        service.replaceItems('someone-else', pathId, { items: [] }, 'uz'),
      ).rejects.toMatchObject({ code: ErrorCode.NOT_OWNER });
      expect(repository.replaceItems).not.toHaveBeenCalled();
    });

    it('rejects replacing items on a published path', async () => {
      vi.mocked(repository.findPathById).mockResolvedValue({ ...baseRow, status: 'published' });

      await expect(
        service.replaceItems(ownerId, pathId, { items: [] }, 'uz'),
      ).rejects.toMatchObject({ code: ErrorCode.VALIDATION_FAILED });
      expect(repository.replaceItems).not.toHaveBeenCalled();
    });

    it('rejects a content item id that does not exist', async () => {
      vi.mocked(repository.filterExistingContentIds).mockResolvedValue(new Set());

      await expect(
        service.replaceItems(
          ownerId,
          pathId,
          { items: [{ itemType: 'content', contentId, isRequired: true }] },
          'uz',
        ),
      ).rejects.toMatchObject({ code: ErrorCode.VALIDATION_FAILED });
      expect(repository.replaceItems).not.toHaveBeenCalled();
    });

    it('replaces the item list in array-index order and reopens a rejected path', async () => {
      vi.mocked(repository.findPathById).mockResolvedValue({ ...baseRow, status: 'rejected' });

      await service.replaceItems(
        ownerId,
        pathId,
        { items: [{ itemType: 'content', contentId, isRequired: true }] },
        'uz',
      );

      expect(repository.replaceItems).toHaveBeenCalledWith(pathId, [
        { itemType: 'content', contentId, isRequired: true },
      ]);
      expect(repository.patchPathWithTranslations).toHaveBeenCalledWith(
        pathId,
        { status: 'draft' },
        [],
      );
    });
  });

  describe('getProgress', () => {
    const repository = {
      findPublishedPathById: vi.fn(),
      listItems: vi.fn(),
      listCompletionsForUser: vi.fn(),
    } as unknown as PathsRepository;

    const authz = { satisfiesRoleRequirement: vi.fn() } as unknown as AuthzService;
    const service = new PathsService(repository, authz, fakeMedia(), fakeModeration(), fakeAudit());

    beforeEach(() => {
      vi.clearAllMocks();
      vi.mocked(repository.findPublishedPathById).mockResolvedValue({
        ...baseRow,
        status: 'published',
      });
    });

    it('returns null percent when there are zero required items', async () => {
      vi.mocked(repository.listItems).mockResolvedValue([
        {
          id: 'item-1',
          pathId,
          sortOrder: 0,
          itemType: 'content',
          contentId: 'content-1',
          testId: null,
          isRequired: false,
        },
      ]);
      vi.mocked(repository.listCompletionsForUser).mockResolvedValue([]);

      const result = await service.getProgress('student-1', pathId);
      expect(result.percent).toBeNull();
      expect(result.requiredItems).toBe(0);
    });

    it('computes percent from completed required items only', async () => {
      vi.mocked(repository.listItems).mockResolvedValue([
        {
          id: 'item-1',
          pathId,
          sortOrder: 0,
          itemType: 'content',
          contentId: 'content-1',
          testId: null,
          isRequired: true,
        },
        {
          id: 'item-2',
          pathId,
          sortOrder: 1,
          itemType: 'content',
          contentId: 'content-2',
          testId: null,
          isRequired: true,
        },
        {
          id: 'item-3',
          pathId,
          sortOrder: 2,
          itemType: 'content',
          contentId: 'content-3',
          testId: null,
          isRequired: false,
        },
      ]);
      // `item-3` is completed too but NOT required — deliberately makes `completedItems`
      // (2) differ from `completedRequiredItems` (1), so a `percent` computed off the
      // wrong numerator (`completedItems` instead of `completedRequiredItems`) would
      // read 100, not 50, and this test would catch it.
      vi.mocked(repository.listCompletionsForUser).mockResolvedValue([
        {
          userId: 'student-1',
          pathItemId: 'item-1',
          completedAt: new Date('2026-01-05T00:00:00.000Z'),
        },
        {
          userId: 'student-1',
          pathItemId: 'item-3',
          completedAt: new Date('2026-01-05T00:00:00.000Z'),
        },
      ]);

      const result = await service.getProgress('student-1', pathId);
      expect(result.totalItems).toBe(3);
      expect(result.requiredItems).toBe(2);
      expect(result.completedRequiredItems).toBe(1);
      expect(result.completedItems).toBe(2);
      expect(result.percent).toBe(50);
    });

    it('404s for a path that is not published', async () => {
      vi.mocked(repository.findPublishedPathById).mockResolvedValue(undefined);

      await expect(service.getProgress('student-1', pathId)).rejects.toMatchObject({
        code: ErrorCode.NOT_FOUND,
      });
    });
  });

  describe('completeItem', () => {
    const contentItemId = 'item-content-1';
    const testItemId = 'item-test-1';
    const contentItemRow = {
      id: contentItemId,
      pathId,
      sortOrder: 0,
      itemType: 'content' as const,
      contentId: 'content-1',
      testId: null,
      isRequired: true,
    };
    const testItemRow = {
      id: testItemId,
      pathId,
      sortOrder: 1,
      itemType: 'test' as const,
      contentId: null,
      testId: 'test-1',
      isRequired: true,
    };

    const repository = {
      findPublishedPathById: vi.fn(),
      findItemById: vi.fn(),
      completeItem: vi.fn(),
    } as unknown as PathsRepository;

    const authz = { satisfiesRoleRequirement: vi.fn() } as unknown as AuthzService;
    const service = new PathsService(repository, authz, fakeMedia(), fakeModeration(), fakeAudit());

    beforeEach(() => {
      vi.clearAllMocks();
      vi.mocked(repository.findPublishedPathById).mockResolvedValue({
        ...baseRow,
        status: 'published',
      });
    });

    it('completes a content item and returns the repository row', async () => {
      vi.mocked(repository.findItemById).mockResolvedValue(contentItemRow);
      vi.mocked(repository.completeItem).mockResolvedValue({
        userId: 'student-1',
        pathItemId: contentItemId,
        completedAt: new Date('2026-02-01T00:00:00.000Z'),
      });

      const result = await service.completeItem('student-1', pathId, contentItemId);

      expect(repository.completeItem).toHaveBeenCalledWith('student-1', contentItemId);
      expect(result).toEqual({
        pathItemId: contentItemId,
        completedAt: '2026-02-01T00:00:00.000Z',
      });
    });

    // Mutation pin: dropping the published-path filter (calling `completeItem` before
    // checking `findPublishedPathById`) would let this 404 slip through as a 200.
    it('404s when the path is not published', async () => {
      vi.mocked(repository.findPublishedPathById).mockResolvedValue(undefined);

      await expect(service.completeItem('student-1', pathId, contentItemId)).rejects.toMatchObject({
        code: ErrorCode.NOT_FOUND,
      });
      expect(repository.findItemById).not.toHaveBeenCalled();
      expect(repository.completeItem).not.toHaveBeenCalled();
    });

    it('404s when the item does not belong to the path', async () => {
      vi.mocked(repository.findItemById).mockResolvedValue(undefined);

      await expect(service.completeItem('student-1', pathId, 'nope')).rejects.toMatchObject({
        code: ErrorCode.NOT_FOUND,
      });
      expect(repository.completeItem).not.toHaveBeenCalled();
    });

    // Mutation pin: dropping the `itemType !== 'content'` check would let a student
    // complete a `test` item by hand, bypassing the automatic pass-triggered writer.
    it('rejects a test item with VALIDATION_FAILED — test items complete automatically on a pass', async () => {
      vi.mocked(repository.findItemById).mockResolvedValue(testItemRow);

      await expect(service.completeItem('student-1', pathId, testItemId)).rejects.toMatchObject({
        code: ErrorCode.VALIDATION_FAILED,
      });
      expect(repository.completeItem).not.toHaveBeenCalled();
    });
  });

  describe('listMine', () => {
    const repository = {
      listPathsByOwnerPaginated: vi.fn(),
      listTranslationsForPathIds: vi.fn(),
      findLatestReviewsForPathIds: vi.fn(),
      listItemsForPathIds: vi.fn(),
      listContentTitles: vi.fn(),
      listTestTitles: vi.fn(),
    } as unknown as PathsRepository;

    const authz = { satisfiesRoleRequirement: vi.fn() } as unknown as AuthzService;
    const service = new PathsService(repository, authz, fakeMedia(), fakeModeration(), fakeAudit());

    function mineRow(overrides: Partial<LearningPathRow> = {}): LearningPathRow {
      return { ...baseRow, ...overrides };
    }

    beforeEach(() => {
      vi.clearAllMocks();
      vi.mocked(repository.listContentTitles).mockResolvedValue([]);
      vi.mocked(repository.listTestTitles).mockResolvedValue([]);
      vi.mocked(repository.listItemsForPathIds).mockResolvedValue([]);
    });

    it('embeds status, a null latestReview and an empty items list for a path never yet decided with no items', async () => {
      const row = mineRow();
      vi.mocked(repository.listPathsByOwnerPaginated).mockResolvedValue([row]);
      vi.mocked(repository.listTranslationsForPathIds).mockResolvedValue([
        { pathId: row.id, locale: 'uz', title: 'Title', slug: 'title', description: null },
      ]);
      vi.mocked(repository.findLatestReviewsForPathIds).mockResolvedValue(new Map());

      const page = await service.listMine(ownerId, {}, 'uz');

      expect(page.data).toHaveLength(1);
      expect(page.data[0]).toMatchObject({
        id: row.id,
        status: 'draft',
        latestReview: null,
        items: [],
      });
    });

    it('embeds a non-null latestReview when the batched map has one for the row', async () => {
      const row = mineRow({ id: '01927e1a-0000-7000-8000-000000000102', status: 'rejected' });
      vi.mocked(repository.listPathsByOwnerPaginated).mockResolvedValue([row]);
      vi.mocked(repository.listTranslationsForPathIds).mockResolvedValue([
        { pathId: row.id, locale: 'uz', title: 'Title', slug: 'title', description: null },
      ]);
      vi.mocked(repository.findLatestReviewsForPathIds).mockResolvedValue(
        new Map([
          [
            row.id,
            {
              decision: 'rejected',
              reason: 'Needs more detail in the description',
              createdAt: new Date('2026-01-02T00:00:00.000Z'),
            },
          ],
        ]),
      );

      const page = await service.listMine(ownerId, {}, 'uz');

      expect(page.data[0]?.latestReview).toEqual({
        decision: 'rejected',
        reason: 'Needs more detail in the description',
        createdAt: '2026-01-02T00:00:00.000Z',
      });
    });

    it("groups items by their own pathId, never leaking one path's items onto a sibling row", async () => {
      const rowA = mineRow({ id: '01927e1a-0000-7000-8000-000000000103' });
      const rowB = mineRow({
        id: '01927e1a-0000-7000-8000-000000000104',
        createdAt: new Date('2025-12-31T00:00:00.000Z'),
      });
      vi.mocked(repository.listPathsByOwnerPaginated).mockResolvedValue([rowA, rowB]);
      vi.mocked(repository.listTranslationsForPathIds).mockResolvedValue([
        { pathId: rowA.id, locale: 'uz', title: 'A', slug: 'a', description: null },
        { pathId: rowB.id, locale: 'uz', title: 'B', slug: 'b', description: null },
      ]);
      vi.mocked(repository.findLatestReviewsForPathIds).mockResolvedValue(new Map());
      const itemA: LearningPathItemRow = {
        id: 'item-a',
        pathId: rowA.id,
        sortOrder: 0,
        itemType: 'content',
        contentId: 'content-a',
        testId: null,
        isRequired: true,
      };
      const itemB: LearningPathItemRow = {
        id: 'item-b',
        pathId: rowB.id,
        sortOrder: 0,
        itemType: 'test',
        contentId: null,
        testId: 'test-b',
        isRequired: true,
      };
      vi.mocked(repository.listItemsForPathIds).mockResolvedValue([itemA, itemB]);

      const page = await service.listMine(ownerId, {}, 'uz');

      const byId = new Map(page.data.map((row) => [row.id, row]));
      expect(byId.get(rowA.id)?.items).toEqual([
        expect.objectContaining({ id: 'item-a', contentId: 'content-a' }),
      ]);
      expect(byId.get(rowB.id)?.items).toEqual([
        expect.objectContaining({ id: 'item-b', testId: 'test-b' }),
      ]);
    });

    /**
     * The batching contract itself (docs/05-API.md § Learning paths, P7-T21b): one
     * `findLatestReviewsForPathIds` call and one `listItemsForPathIds` call for the whole
     * page, never one per row. A per-row N+1 regression would call either once per path in
     * `rows`; this proves both call counts stay 1 regardless of page size.
     */
    it('calls findLatestReviewsForPathIds and listItemsForPathIds exactly once for a multi-row page — never N+1', async () => {
      const rowA = mineRow({ id: '01927e1a-0000-7000-8000-000000000105' });
      const rowB = mineRow({
        id: '01927e1a-0000-7000-8000-000000000106',
        createdAt: new Date('2025-12-30T00:00:00.000Z'),
      });
      vi.mocked(repository.listPathsByOwnerPaginated).mockResolvedValue([rowA, rowB]);
      vi.mocked(repository.listTranslationsForPathIds).mockResolvedValue([
        { pathId: rowA.id, locale: 'uz', title: 'A', slug: 'a', description: null },
        { pathId: rowB.id, locale: 'uz', title: 'B', slug: 'b', description: null },
      ]);
      vi.mocked(repository.findLatestReviewsForPathIds).mockResolvedValue(new Map());

      await service.listMine(ownerId, {}, 'uz');

      expect(repository.findLatestReviewsForPathIds).toHaveBeenCalledTimes(1);
      expect(repository.findLatestReviewsForPathIds).toHaveBeenCalledWith([rowA.id, rowB.id]);
      expect(repository.listItemsForPathIds).toHaveBeenCalledTimes(1);
      expect(repository.listItemsForPathIds).toHaveBeenCalledWith([rowA.id, rowB.id]);
    });
  });
});
