import { Logger } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { ContentRepository } from '../content/content.repository';
import type { ContentService } from '../content/content.service';
import type { DbClient } from '../db/client';
import type { LibraryRepository } from '../library/library.repository';
import type { AssessmentService } from '../assessment/assessment.service';
import type { NotificationsProducer } from '../notifications/notifications-producer.service';
import type { ModerationCandidate, ModerationRepository } from './moderation.repository';
import { ModerationService } from './moderation.service';

/**
 * A sentinel standing in for the transaction handle `decide()` opens and threads down
 * (owner ruling, 2026-08-29 — "decide() owns ONE transaction"). Every seam mock below
 * gets called with this exact value as its `executor` argument — asserting that proves
 * they all ran inside the same transaction `decide()` opened, not each on their own.
 */
const TX = { __tag: 'tx' } as unknown as DbClient['db'];

function candidate(overrides: Partial<ModerationCandidate>): ModerationCandidate {
  return {
    targetType: 'content',
    targetId: '11111111-1111-4111-8111-111111111111',
    title: 'Untitled',
    locale: 'uz',
    authorId: 'author-1',
    submittedAt: new Date('2026-08-29T00:00:00Z'),
    ...overrides,
  };
}

describe('ModerationService', () => {
  let repository: ModerationRepository;
  let contentService: ContentService;
  let contentRepository: ContentRepository;
  let libraryRepository: LibraryRepository;
  let assessmentService: AssessmentService;
  let notifications: NotificationsProducer;
  let dbClient: DbClient;
  let service: ModerationService;

  beforeEach(() => {
    repository = {
      fetchCandidates: vi.fn(async () => []),
      loadTargetMeta: vi.fn(),
      transitionPath: vi.fn(async () => true),
      findLatestContentRevisionNo: vi.fn(async () => null),
      findLatestReviewRevisionNos: vi.fn(async () => new Map()),
      insertReview: vi.fn(),
    } as unknown as ModerationRepository;

    contentService = {
      publish: vi.fn(async () => ({}) as never),
      reject: vi.fn(async () => ({}) as never),
    } as unknown as ContentService;

    contentRepository = {
      findItemById: vi.fn(),
      findPendingRevision: vi.fn(),
      listTranslations: vi.fn(async () => []),
    } as unknown as ContentRepository;

    libraryRepository = {
      transitionFromInReview: vi.fn(),
    } as unknown as LibraryRepository;

    assessmentService = {
      publishTest: vi.fn(async () => ({}) as never),
      rejectTest: vi.fn(async () => ({}) as never),
    } as unknown as AssessmentService;

    notifications = {
      create: vi.fn(async () => ({}) as never),
    } as unknown as NotificationsProducer;

    // `decide()` opens `this.dbClient.db.transaction(...)` and threads the callback's
    // `tx` argument down through every seam — the mock below hands it `TX` so the
    // per-test assertions can prove that threading actually happened.
    dbClient = {
      db: { transaction: vi.fn(async (fn: (tx: DbClient['db']) => Promise<unknown>) => fn(TX)) },
    } as unknown as DbClient;

    service = new ModerationService(
      repository,
      contentService,
      contentRepository,
      libraryRepository,
      assessmentService,
      notifications,
      dbClient,
    );
  });

  describe('getQueue', () => {
    it('merges candidates from multiple target types, sorted submittedAt DESC then targetId DESC', async () => {
      vi.mocked(repository.fetchCandidates).mockImplementation(async (targetType) => {
        if (targetType === 'content') {
          return [
            candidate({
              targetType: 'content',
              targetId: 'aaaaaaaa-0000-4000-8000-000000000001',
              submittedAt: new Date('2026-08-29T10:00:00Z'),
            }),
          ];
        }
        if (targetType === 'library_item') {
          return [
            candidate({
              targetType: 'library_item',
              targetId: 'bbbbbbbb-0000-4000-8000-000000000002',
              submittedAt: new Date('2026-08-29T12:00:00Z'),
            }),
          ];
        }
        return [];
      });

      const result = await service.getQueue({});

      expect(result.data.map((item) => item.targetId)).toEqual([
        'bbbbbbbb-0000-4000-8000-000000000002',
        'aaaaaaaa-0000-4000-8000-000000000001',
      ]);
      // All four types are queried when no targetType filter is given.
      expect(vi.mocked(repository.fetchCandidates)).toHaveBeenCalledTimes(4);
    });

    it('queries only the requested type when targetType filter is given', async () => {
      await service.getQueue({ targetType: 'test' });
      expect(vi.mocked(repository.fetchCandidates)).toHaveBeenCalledTimes(1);
      expect(vi.mocked(repository.fetchCandidates)).toHaveBeenCalledWith(
        'test',
        expect.any(Number),
        undefined,
      );
    });

    it('rejects a malformed cursor with VALIDATION_FAILED', async () => {
      await expect(service.getQueue({ cursor: 'not-base64url-json' })).rejects.toMatchObject({
        code: 'VALIDATION_FAILED',
      });
    });
  });

  describe('decide (via approve/reject)', () => {
    it('throws NOT_FOUND when the target does not exist', async () => {
      vi.mocked(repository.loadTargetMeta).mockResolvedValue(undefined);

      await expect(
        service.approve('mod-1', 'content', '11111111-1111-4111-8111-111111111111'),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
      expect(repository.insertReview).not.toHaveBeenCalled();
    });

    it('throws ALREADY_DECIDED when the target is not in_review, and writes no review row', async () => {
      vi.mocked(repository.loadTargetMeta).mockResolvedValue({
        status: 'published',
        authorId: 'author-1',
      });

      await expect(
        service.approve('mod-1', 'content', '11111111-1111-4111-8111-111111111111'),
      ).rejects.toMatchObject({ code: 'ALREADY_DECIDED' });
      expect(repository.insertReview).not.toHaveBeenCalled();
      expect(contentService.publish).not.toHaveBeenCalled();
    });

    it('approve delegates to ContentService.publish for content, then writes the review row and notifies the author', async () => {
      vi.mocked(repository.loadTargetMeta).mockResolvedValue({
        status: 'in_review',
        authorId: 'author-1',
      });
      vi.mocked(repository.findLatestContentRevisionNo).mockResolvedValue(2);
      vi.mocked(repository.insertReview).mockResolvedValue({
        id: 'cccccccc-0000-4000-8000-000000000001',
        targetType: 'content',
        targetId: '11111111-1111-4111-8111-111111111111',
        revisionNo: 2,
        reviewerId: 'mod-1',
        decision: 'approved',
        reason: null,
        createdAt: new Date('2026-08-29T00:00:00Z'),
      });

      const result = await service.approve(
        'mod-1',
        'content',
        '11111111-1111-4111-8111-111111111111',
      );

      expect(contentService.publish).toHaveBeenCalledWith(
        'mod-1',
        '11111111-1111-4111-8111-111111111111',
        TX,
      );
      expect(repository.insertReview).toHaveBeenCalledWith(
        {
          targetType: 'content',
          targetId: '11111111-1111-4111-8111-111111111111',
          revisionNo: 2,
          reviewerId: 'mod-1',
          decision: 'approved',
          reason: null,
        },
        TX,
      );
      expect(notifications.create).toHaveBeenCalledWith({
        userId: 'author-1',
        type: 'content.approved',
        payload: { targetType: 'content', targetId: '11111111-1111-4111-8111-111111111111' },
      });
      expect(result.decision).toBe('approved');
    });

    it('reject with decision=changes_requested delegates to ContentService.reject and notifies content.changes_requested', async () => {
      vi.mocked(repository.loadTargetMeta).mockResolvedValue({
        status: 'in_review',
        authorId: 'author-1',
      });
      vi.mocked(repository.insertReview).mockResolvedValue({
        id: 'cccccccc-0000-4000-8000-000000000002',
        targetType: 'content',
        targetId: '11111111-1111-4111-8111-111111111111',
        revisionNo: 1,
        reviewerId: 'mod-1',
        decision: 'changes_requested',
        reason: 'Please add a source',
        createdAt: new Date('2026-08-29T00:00:00Z'),
      });

      await service.reject(
        'mod-1',
        'content',
        '11111111-1111-4111-8111-111111111111',
        'changes_requested',
        'Please add a source',
      );

      expect(contentService.reject).toHaveBeenCalledWith(
        'mod-1',
        '11111111-1111-4111-8111-111111111111',
        TX,
      );
      expect(notifications.create).toHaveBeenCalledWith({
        userId: 'author-1',
        type: 'content.changes_requested',
        payload: { targetType: 'content', targetId: '11111111-1111-4111-8111-111111111111' },
      });
    });

    it('approve for library_item delegates to LibraryRepository.transitionFromInReview', async () => {
      const targetId = '22222222-2222-4222-8222-222222222222';
      vi.mocked(repository.loadTargetMeta).mockResolvedValue({
        status: 'in_review',
        authorId: 'author-2',
      });
      const row = { id: targetId, status: 'published' } as never;
      vi.mocked(libraryRepository.transitionFromInReview).mockResolvedValue(row);
      vi.mocked(repository.insertReview).mockResolvedValue({
        id: 'cccccccc-0000-4000-8000-000000000003',
        targetType: 'library_item',
        targetId,
        revisionNo: null,
        reviewerId: 'mod-1',
        decision: 'approved',
        reason: null,
        createdAt: new Date('2026-08-29T00:00:00Z'),
      });

      await service.approve('mod-1', 'library_item', targetId);

      expect(libraryRepository.transitionFromInReview).toHaveBeenCalledWith(
        targetId,
        'published',
        TX,
      );
      // library_item has no revisions table — revision_no is always null on the decision row.
      expect(repository.insertReview).toHaveBeenCalledWith(
        expect.objectContaining({ revisionNo: null }),
        TX,
      );
    });

    it('approve for library_item throws ALREADY_DECIDED and writes no review row when the atomic transition matches zero rows (lost race)', async () => {
      const targetId = '22222222-2222-4222-8222-222222222222';
      vi.mocked(repository.loadTargetMeta).mockResolvedValue({
        status: 'in_review',
        authorId: 'author-2',
      });
      vi.mocked(libraryRepository.transitionFromInReview).mockResolvedValue(undefined);

      await expect(service.approve('mod-1', 'library_item', targetId)).rejects.toMatchObject({
        code: 'ALREADY_DECIDED',
      });
      expect(repository.insertReview).not.toHaveBeenCalled();
      expect(notifications.create).not.toHaveBeenCalled();
    });

    it('reject for path delegates to ModerationRepository.transitionPath', async () => {
      const targetId = '33333333-3333-4333-8333-333333333333';
      vi.mocked(repository.loadTargetMeta).mockResolvedValue({
        status: 'in_review',
        authorId: 'author-3',
      });
      vi.mocked(repository.insertReview).mockResolvedValue({
        id: 'cccccccc-0000-4000-8000-000000000004',
        targetType: 'path',
        targetId,
        revisionNo: null,
        reviewerId: 'mod-1',
        decision: 'rejected',
        reason: 'Not ready',
        createdAt: new Date('2026-08-29T00:00:00Z'),
      });

      await service.reject('mod-1', 'path', targetId, 'rejected', 'Not ready');

      expect(repository.transitionPath).toHaveBeenCalledWith(targetId, 'rejected', TX);
    });

    it('reject for path throws ALREADY_DECIDED and writes no review row when transitionPath matches zero rows (lost race)', async () => {
      const targetId = '33333333-3333-4333-8333-333333333333';
      vi.mocked(repository.loadTargetMeta).mockResolvedValue({
        status: 'in_review',
        authorId: 'author-3',
      });
      vi.mocked(repository.transitionPath).mockResolvedValue(false);

      await expect(
        service.reject('mod-1', 'path', targetId, 'rejected', 'Not ready'),
      ).rejects.toMatchObject({ code: 'ALREADY_DECIDED' });
      expect(repository.insertReview).not.toHaveBeenCalled();
      expect(notifications.create).not.toHaveBeenCalled();
    });

    it('a notification producer failure never fails a committed decision — the review row still returns, and the failure is logged', async () => {
      vi.mocked(repository.loadTargetMeta).mockResolvedValue({
        status: 'in_review',
        authorId: 'author-1',
      });
      vi.mocked(repository.insertReview).mockResolvedValue({
        id: 'cccccccc-0000-4000-8000-000000000005',
        targetType: 'content',
        targetId: '11111111-1111-4111-8111-111111111111',
        revisionNo: null,
        reviewerId: 'mod-1',
        decision: 'approved',
        reason: null,
        createdAt: new Date('2026-08-29T00:00:00Z'),
      });
      vi.mocked(notifications.create).mockRejectedValue(new Error('producer unavailable'));
      const loggerSpy = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);

      const result = await service.approve(
        'mod-1',
        'content',
        '11111111-1111-4111-8111-111111111111',
      );

      expect(result.decision).toBe('approved');
      expect(loggerSpy).toHaveBeenCalledWith(expect.stringContaining('notification_failed'));
      loggerSpy.mockRestore();
    });
  });
});
