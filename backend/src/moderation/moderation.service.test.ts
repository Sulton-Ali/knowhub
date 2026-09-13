import { Logger } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { ContentMediaService } from '../content/content-media.service';
import type { ContentRepository } from '../content/content.repository';
import type { ContentService } from '../content/content.service';
import type { DbClient } from '../db/client';
import type { LibraryRepository } from '../library/library.repository';
import type { PathsRepository } from '../paths/paths.repository';
import type { AssessmentModerationReadService } from '../assessment/assessment-moderation-read.service';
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
  let contentMedia: ContentMediaService;
  let libraryRepository: LibraryRepository;
  let assessmentService: AssessmentService;
  let assessmentModerationRead: AssessmentModerationReadService;
  let pathsRepository: PathsRepository;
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
      // A generic stand-in for `auth_user.name` keyed by whatever id is requested — good
      // enough for every test below, which only checks `author.id`/`authorId` line up, not
      // a specific name string.
      findDisplayNames: vi.fn(
        async (ids: string[]) => new Map(ids.map((id) => [id, `Name ${id}`])),
      ),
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
      findLatestReview: vi.fn(async () => undefined),
    } as unknown as ContentRepository;

    contentMedia = {
      hydrateGallery: vi.fn(async () => []),
    } as unknown as ContentMediaService;

    libraryRepository = {
      transitionFromInReview: vi.fn(),
      findItemById: vi.fn(),
      listTranslations: vi.fn(async () => []),
    } as unknown as LibraryRepository;

    assessmentService = {
      publishTest: vi.fn(async () => ({}) as never),
      rejectTest: vi.fn(async () => ({}) as never),
    } as unknown as AssessmentService;

    assessmentModerationRead = {
      getTestDetailForModeration: vi.fn(async () => undefined),
    } as unknown as AssessmentModerationReadService;

    pathsRepository = {
      findPathById: vi.fn(),
      listTranslations: vi.fn(async () => []),
      listItems: vi.fn(async () => []),
      listContentTitles: vi.fn(async () => []),
      listTestTitles: vi.fn(async () => []),
    } as unknown as PathsRepository;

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
      contentMedia,
      libraryRepository,
      assessmentService,
      assessmentModerationRead,
      pathsRepository,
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

    it('resolves each row its own author, batched in exactly one findDisplayNames call for the whole page', async () => {
      vi.mocked(repository.fetchCandidates).mockImplementation(async (targetType) => {
        if (targetType === 'content') {
          return [
            candidate({
              targetId: 'aaaaaaaa-0000-4000-8000-000000000009',
              authorId: 'author-9',
              submittedAt: new Date('2026-08-29T11:00:00Z'),
            }),
          ];
        }
        if (targetType === 'library_item') {
          return [
            candidate({
              targetType: 'library_item',
              targetId: 'bbbbbbbb-0000-4000-8000-000000000011',
              authorId: 'author-11',
              submittedAt: new Date('2026-08-29T10:00:00Z'),
            }),
          ];
        }
        return [];
      });

      const result = await service.getQueue({});

      expect(result.data).toHaveLength(2);
      const byAuthorId = new Map(result.data.map((item) => [item.authorId, item]));
      expect(byAuthorId.get('author-9')).toMatchObject({
        author: { id: 'author-9', displayName: 'Name author-9' },
      });
      expect(byAuthorId.get('author-11')).toMatchObject({
        author: { id: 'author-11', displayName: 'Name author-11' },
      });
      // One batch call for the whole page, carrying BOTH distinct ids — never one call
      // per row.
      expect(vi.mocked(repository.findDisplayNames)).toHaveBeenCalledTimes(1);
      const requestedIds = vi.mocked(repository.findDisplayNames).mock.calls[0]?.[0];
      expect(new Set(requestedIds)).toEqual(new Set(['author-9', 'author-11']));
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

  describe('getDetail', () => {
    const contentId = '44444444-4444-4444-8444-444444444444';
    const contentRow = {
      id: contentId,
      type: 'post',
      status: 'draft',
      categoryId: '01927e1a-0000-7000-8000-0000000000c1',
      authorId: 'author-1',
      coverMediaId: null,
      videoProvider: null,
      videoUrl: null,
      videoId: null,
      videoDurationSeconds: null,
      accessLevel: 'public',
      originalLocale: 'uz',
      readingTimeMinutes: 1,
      viewCount: 0,
      publishedAt: null,
      createdAt: new Date('2026-08-04T10:00:00Z'),
      updatedAt: new Date('2026-08-04T10:00:00Z'),
      deletedAt: null,
    };

    it('content — returns any status (draft, not just published/in_review), gallery composed in', async () => {
      vi.mocked(contentRepository.findItemById).mockResolvedValue(contentRow as never);
      vi.mocked(contentRepository.listTranslations).mockResolvedValue([]);
      vi.mocked(contentMedia.hydrateGallery).mockResolvedValue([
        {
          mediaId: '01927e1a-0000-7000-8000-0000000000d1',
          sortOrder: 0,
          blurhash: null,
          variants: [],
          caption: {},
        },
      ] as never);

      const result = await service.getDetail('content', contentId);

      expect(result).toMatchObject({ targetType: 'content' });
      if (result.targetType !== 'content') {
        throw new Error('expected content variant');
      }
      expect(result.item.status).toBe('draft');
      expect(result.item.gallery).toHaveLength(1);
      expect(result.author).toEqual({ id: 'author-1', displayName: 'Name author-1' });
    });

    it('content — throws NOT_FOUND when the item does not exist (or is soft-deleted)', async () => {
      vi.mocked(contentRepository.findItemById).mockResolvedValue(undefined);

      await expect(service.getDetail('content', contentId)).rejects.toMatchObject({
        code: 'NOT_FOUND',
      });
    });

    it('test — delegates to AssessmentModerationReadService.getTestDetailForModeration and wraps the result', async () => {
      const testId = '55555555-5555-4555-8555-555555555555';
      const detail = {
        id: testId,
        authorId: 'author-1',
        categoryId: '01927e1a-0000-7000-8000-0000000000c1',
        status: 'in_review',
        originalLocale: 'uz',
        timeLimitSeconds: null,
        questionCount: 10,
        passScorePercent: 60,
        maxAttempts: null,
        shuffleQuestions: true,
        shuffleOptions: true,
        revealAnswers: 'after_submit',
        pointsReward: 10,
        grantsCertificate: false,
        certificateTemplateId: null,
        availableFrom: null,
        availableTo: null,
        accessLevel: 'registered',
        publishedAt: null,
        createdAt: '2026-08-04T10:00:00Z',
        updatedAt: '2026-08-04T10:00:00Z',
        translations: [],
        pool: [
          {
            questionId: '01927e1a-0000-7000-8000-0000000000a1',
            sortOrder: 0,
            pointsOverride: null,
          },
        ],
        // P7-T16 — `testAuthoringDetailResponseSchema` now requires `latestReview`
        // (nullable, never optional) — same shape as content's field of the same name.
        latestReview: null,
      };
      vi.mocked(assessmentModerationRead.getTestDetailForModeration).mockResolvedValue(
        detail as never,
      );

      const result = await service.getDetail('test', testId);

      expect(vi.mocked(assessmentModerationRead.getTestDetailForModeration)).toHaveBeenCalledWith(
        testId,
      );
      expect(result).toMatchObject({ targetType: 'test', item: { id: testId } });
    });

    it('test — throws NOT_FOUND when AssessmentModerationReadService.getTestDetailForModeration returns undefined', async () => {
      const testId = '55555555-5555-4555-8555-555555555555';
      vi.mocked(assessmentModerationRead.getTestDetailForModeration).mockResolvedValue(undefined);

      await expect(service.getDetail('test', testId)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });

    /**
     * NOT a claim that `AssessmentModerationReadService.getTestDetailForModeration` can leak a secret
     * through `getTestDetail` and this test would catch it that way — it structurally
     * cannot: `TestAuthoringDetailResponse`'s `pool` entries are `{ questionId, sortOrder,
     * pointsOverride }` with no secret-shaped field to leak in the first place (see
     * `AssessmentModerationReadService.getTestDetailForModeration`'s own doc comment). A field that
     * doesn't exist on the type can't be "flipped to fail" by adding it to a real caller —
     * the mock below smuggles one in anyway (past the TS type via `as never`) specifically
     * to exercise a DIFFERENT, genuinely provable property: `getDetail` always runs its
     * result through `moderationDetailItemSchema.parse()` before returning, so even a
     * smuggled/unexpected field from a misbehaving upstream is stripped, never reaches the
     * caller. Mutation-proof: temporarily change `getTestDetail` to return `{ targetType:
     * 'test', item }` WITHOUT the `.parse()` call — this test then fails (the smuggled
     * fields survive); reverting restores the pass. See this task's PR report for the
     * before/after mutation run.
     */
    it('test — a smuggled graded-secret field on the upstream result is stripped by the schema parse on the way out', async () => {
      const testId = '55555555-5555-4555-8555-555555555555';
      const detail = {
        id: testId,
        authorId: 'author-1',
        categoryId: '01927e1a-0000-7000-8000-0000000000c1',
        status: 'in_review',
        originalLocale: 'uz',
        timeLimitSeconds: null,
        questionCount: 10,
        passScorePercent: 60,
        maxAttempts: null,
        shuffleQuestions: true,
        shuffleOptions: true,
        revealAnswers: 'after_submit',
        pointsReward: 10,
        grantsCertificate: false,
        certificateTemplateId: null,
        availableFrom: null,
        availableTo: null,
        accessLevel: 'registered',
        publishedAt: null,
        createdAt: '2026-08-04T10:00:00Z',
        updatedAt: '2026-08-04T10:00:00Z',
        translations: [],
        pool: [
          {
            questionId: '01927e1a-0000-7000-8000-0000000000a1',
            sortOrder: 0,
            pointsOverride: null,
            // Smuggled — not part of `testPoolEntrySchema`. Only reachable in the response
            // if `getTestDetail` ever skipped its own `moderationDetailItemSchema.parse()`.
            isCorrect: true,
            explanation: 'SECRET_EXPLANATION_TEXT',
          },
        ],
        // P7-T16 — `testAuthoringDetailResponseSchema` now requires `latestReview`
        // (nullable, never optional) — same shape as content's field of the same name.
        latestReview: null,
      };
      vi.mocked(assessmentModerationRead.getTestDetailForModeration).mockResolvedValue(
        detail as never,
      );

      const result = await service.getDetail('test', testId);

      if (result.targetType !== 'test') {
        throw new Error('expected test variant');
      }
      expect(result.item.pool[0]).not.toHaveProperty('isCorrect');
      expect(result.item.pool[0]).not.toHaveProperty('explanation');
      expect(JSON.stringify(result)).not.toContain('SECRET_EXPLANATION_TEXT');
    });

    it('library_item — returns any status (unpublished included), resolving one locale as authored', async () => {
      const libraryItemId = '66666666-6666-4666-8666-666666666666';
      vi.mocked(libraryRepository.findItemById).mockResolvedValue({
        id: libraryItemId,
        itemType: 'law',
        categoryId: '01927e1a-0000-7000-8000-0000000000c1',
        submittedBy: '01927e1a-0000-7000-8000-0000000000e1',
        url: 'https://lex.uz/x',
        urlHash: 'hash',
        sourceName: null,
        authorName: null,
        publishedYear: null,
        contentLocale: 'uz',
        status: 'in_review',
        lastCheckedAt: null,
        isReachable: null,
        createdAt: new Date('2026-08-04T10:00:00Z'),
        updatedAt: new Date('2026-08-04T10:00:00Z'),
        deletedAt: null,
      } as never);
      vi.mocked(libraryRepository.listTranslations).mockResolvedValue([
        { libraryItemId, locale: 'uz', title: 'Kodeks', description: 'Tavsif' },
      ] as never);

      const result = await service.getDetail('library_item', libraryItemId);

      expect(result).toMatchObject({
        targetType: 'library_item',
        // `status` is moderation-only (owner ruling, 2026-08-30) — the public
        // `libraryDetailResponseSchema` never carries it.
        item: { title: 'Kodeks', locale: 'uz', status: 'in_review' },
      });
    });

    it('library_item — throws NOT_FOUND when the item does not exist', async () => {
      vi.mocked(libraryRepository.findItemById).mockResolvedValue(undefined);

      await expect(
        service.getDetail('library_item', '66666666-6666-4666-8666-666666666666'),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });

    it('path — returns any status, hydrating items via PathsRepository reads', async () => {
      const pathId = '77777777-7777-4777-8777-777777777777';
      vi.mocked(pathsRepository.findPathById).mockResolvedValue({
        id: pathId,
        authorId: 'author-1',
        categoryId: '01927e1a-0000-7000-8000-0000000000c1',
        status: 'draft',
        coverMediaId: null,
        accessLevel: 'public',
        publishedAt: null,
        createdAt: new Date('2026-08-04T10:00:00Z'),
        deletedAt: null,
      } as never);
      vi.mocked(pathsRepository.listTranslations).mockResolvedValue([
        { pathId, locale: 'uz', title: 'Kirish', slug: 'kirish', description: null },
      ] as never);
      vi.mocked(pathsRepository.listItems).mockResolvedValue([]);

      const result = await service.getDetail('path', pathId);

      expect(result).toMatchObject({
        targetType: 'path',
        // `status` is moderation-only (owner ruling, 2026-08-30) — the public
        // `pathDetailResponseSchema` never carries it.
        item: { title: 'Kirish', status: 'draft' },
      });
      if (result.targetType !== 'path') {
        throw new Error('expected path variant');
      }
      expect(result.item.items).toEqual([]);
    });

    it('path — throws NOT_FOUND when the path does not exist', async () => {
      vi.mocked(pathsRepository.findPathById).mockResolvedValue(undefined);

      await expect(
        service.getDetail('path', '77777777-7777-4777-8777-777777777777'),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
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

    it('throws SELF_MODERATION_FORBIDDEN when the moderator is the target author — checked before ALREADY_DECIDED', async () => {
      vi.mocked(repository.loadTargetMeta).mockResolvedValue({
        // `published` here would trip ALREADY_DECIDED if the status gate ran first —
        // asserting SELF_MODERATION_FORBIDDEN instead proves the identity check runs
        // BEFORE the status check (`05-API.md` § Moderation, same ordering the two
        // `super_admin` revoke rules already use).
        status: 'published',
        authorId: 'mod-1',
      });

      await expect(
        service.approve('mod-1', 'content', '11111111-1111-4111-8111-111111111111'),
      ).rejects.toMatchObject({ code: 'SELF_MODERATION_FORBIDDEN' });
      expect(repository.insertReview).not.toHaveBeenCalled();
      expect(contentService.publish).not.toHaveBeenCalled();
    });

    it('throws SELF_MODERATION_FORBIDDEN on reject too, for every target type, writing no review row', async () => {
      for (const targetType of ['content', 'test', 'library_item', 'path'] as const) {
        vi.mocked(repository.loadTargetMeta).mockResolvedValue({
          status: 'in_review',
          authorId: 'mod-1',
        });

        await expect(
          service.reject(
            'mod-1',
            targetType,
            '11111111-1111-4111-8111-111111111111',
            'rejected',
            'Some reason text here',
          ),
        ).rejects.toMatchObject({ code: 'SELF_MODERATION_FORBIDDEN' });
      }
      expect(repository.insertReview).not.toHaveBeenCalled();
      expect(contentService.reject).not.toHaveBeenCalled();
      expect(assessmentService.rejectTest).not.toHaveBeenCalled();
      expect(libraryRepository.transitionFromInReview).not.toHaveBeenCalled();
      expect(repository.transitionPath).not.toHaveBeenCalled();
    });

    it('a DIFFERENT moderator than the author still succeeds', async () => {
      vi.mocked(repository.loadTargetMeta).mockResolvedValue({
        status: 'in_review',
        authorId: 'author-1',
      });
      vi.mocked(repository.insertReview).mockResolvedValue({
        id: 'cccccccc-0000-4000-8000-000000000006',
        targetType: 'content',
        targetId: '11111111-1111-4111-8111-111111111111',
        revisionNo: null,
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

      expect(result.decision).toBe('approved');
      expect(contentService.publish).toHaveBeenCalled();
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
