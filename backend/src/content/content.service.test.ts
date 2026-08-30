import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ErrorCode } from '@knowhub/contracts';

import { ContentService } from './content.service';
import type { ContentRepository } from './content.repository';
import type { ContentRevisionSnapshot } from './content-revision-snapshot';
import type { DbExecutor } from '../audit/audit.repository';
import type { MediaRepository } from '../media/media.repository';

const validBodyJson = {
  type: 'doc',
  content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Hello' }] }],
};

/**
 * A sentinel standing in for `ModerationService#decide()`'s open transaction. `publish`/
 * `reject` take an optional `executor` for exactly this reason — every read they run
 * inside a moderation decision must stay on this same connection, never fall back to the
 * pool (`this.dbClient.db` inside the repository), or ten concurrent decisions exhaust
 * the pool (max 10, `connectionTimeoutMillis: 0` — waits forever) and hang the API.
 */
const TX = { __tag: 'tx' } as unknown as DbExecutor;

describe('ContentService', () => {
  let repository: ContentRepository;
  let mediaRepository: MediaRepository;
  let service: ContentService;

  const draftRow = {
    id: '11111111-1111-4111-8111-111111111111',
    type: 'post' as const,
    authorId: 'teacher_1',
    categoryId: '22222222-2222-4222-8222-222222222222',
    status: 'draft' as const,
    originalLocale: 'uz' as const,
    coverMediaId: null,
    videoProvider: null,
    videoUrl: null,
    videoId: null,
    videoDurationSeconds: null,
    accessLevel: 'public' as const,
    priceMinor: null,
    currency: null,
    readingTimeMinutes: null,
    viewCount: 0,
    bookmarkCount: 0,
    publishedAt: null,
    scheduledAt: null,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    deletedAt: null,
  };

  beforeEach(() => {
    repository = {
      findItemById: vi.fn(),
      listItemsByAuthorPaginated: vi.fn(),
      listTranslationsForContentIds: vi.fn(),
      insertItem: vi.fn(),
      updateItem: vi.fn(),
      listTranslations: vi.fn(),
      findLatestReview: vi.fn(async () => undefined),
      findTranslation: vi.fn(),
      upsertTranslation: vi.fn(),
      deleteTranslation: vi.fn(),
      slugTakenByOtherContent: vi.fn(),
      submitForReview: vi.fn(),
      publishItem: vi.fn(),
      rejectItem: vi.fn(),
      // Default: the locked read-merge-write succeeds (a staged revision) — the specific
      // lost-race/not-editable tests below override this per-call with
      // `mockResolvedValueOnce`. `ContentRepository#stagePublishedEdit` now owns the whole
      // find-baseline/merge/get-or-create flow that used to be three separate mocked
      // calls (`findPendingRevision`/`listTranslations`/`upsertPendingRevisionSnapshot`) —
      // see that method's own JSDoc.
      stagePublishedEdit: vi.fn(async () => ({
        outcome: 'staged' as const,
        revision: {
          id: 'rev_default',
          contentId: 'unused',
          revisionNo: 1,
          snapshot: { item: {}, translations: [] },
          status: 'in_review' as const,
          createdBy: 'unused',
          createdAt: new Date(),
        },
      })),
      claimPendingRevision: vi.fn(async () => undefined),
      claimAndApplyPendingRevision: vi.fn(async () => undefined),
      archiveItem: vi.fn(),
      softDeleteItem: vi.fn(),
      isUniqueViolation: vi.fn(),
    } as unknown as ContentRepository;

    mediaRepository = {
      findAssetById: vi.fn(),
    } as unknown as MediaRepository;

    service = new ContentService(repository, mediaRepository);
  });

  it('rejects PATCH videoUrl when content type is not video', async () => {
    vi.mocked(repository.findItemById).mockResolvedValue(draftRow);

    await expect(
      service.patchContent('teacher_1', draftRow.id, {
        videoUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      }),
    ).rejects.toMatchObject({ code: ErrorCode.VALIDATION_FAILED });
  });

  it('throws NOT_OWNER when author differs from caller', async () => {
    vi.mocked(repository.findItemById).mockResolvedValue(draftRow);

    await expect(service.submit('other_user', draftRow.id)).rejects.toMatchObject({
      code: ErrorCode.NOT_OWNER,
    });
  });

  it('blocks deleting the original locale translation', async () => {
    vi.mocked(repository.findItemById).mockResolvedValue(draftRow);

    await expect(service.deleteTranslation('teacher_1', draftRow.id, 'uz')).rejects.toMatchObject({
      code: ErrorCode.VALIDATION_FAILED,
    });
  });

  it('throws SLUG_TAKEN when slug is used by another item', async () => {
    vi.mocked(repository.findItemById).mockResolvedValue(draftRow);
    vi.mocked(repository.slugTakenByOtherContent).mockResolvedValue(true);

    await expect(
      service.upsertTranslation('teacher_1', draftRow.id, 'uz', {
        title: 'Title',
        bodyJson: validBodyJson,
      }),
    ).rejects.toMatchObject({ code: ErrorCode.SLUG_TAKEN });
  });

  it('throws MISSING_TRANSLATION on submit without original locale row', async () => {
    vi.mocked(repository.findItemById).mockResolvedValue(draftRow);
    vi.mocked(repository.findTranslation).mockResolvedValue(undefined);

    await expect(service.submit('teacher_1', draftRow.id)).rejects.toMatchObject({
      code: ErrorCode.MISSING_TRANSLATION,
    });
    expect(repository.submitForReview).not.toHaveBeenCalled();
  });

  it('delegates submit to submitForReview after translation check', async () => {
    vi.mocked(repository.findItemById).mockResolvedValue(draftRow);
    vi.mocked(repository.findTranslation).mockResolvedValue({
      id: 'tr_1',
      contentId: draftRow.id,
      locale: 'uz',
      title: 'T',
      slug: 't',
      summary: null,
      bodyJson: validBodyJson,
      bodyHtml: '<p>Hello</p>',
      bodyText: 'Hello',
      titleNorm: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    vi.mocked(repository.listTranslations).mockResolvedValue([]);
    vi.mocked(repository.submitForReview).mockResolvedValue({
      ...draftRow,
      status: 'in_review',
    });

    const result = await service.submit('teacher_1', draftRow.id);

    expect(repository.submitForReview).toHaveBeenCalledTimes(1);
    expect(result.status).toBe('in_review');
  });

  it('getAuthoringDetail includes bodyJson on each translation', async () => {
    vi.mocked(repository.findItemById).mockResolvedValue(draftRow);
    vi.mocked(repository.listTranslations).mockResolvedValue([
      {
        id: 'tr_1',
        contentId: draftRow.id,
        locale: 'uz',
        title: 'T',
        slug: 't',
        summary: null,
        bodyJson: validBodyJson,
        bodyHtml: '<p>Hello</p>',
        bodyText: 'Hello',
        titleNorm: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ]);

    const result = await service.getAuthoringDetail('teacher_1', draftRow.id);

    expect(result.translations[0]?.bodyJson).toEqual(validBodyJson);
    // Owner ruling, 2026-08-29 — `findLatestReview` mocked to `undefined` (never
    // decided) above resolves to `null` here, not an empty object or a thrown error.
    expect(result.latestReview).toBeNull();
  });

  it('getAuthoringDetail surfaces the latest moderation_reviews decision as latestReview', async () => {
    vi.mocked(repository.findItemById).mockResolvedValue(draftRow);
    vi.mocked(repository.listTranslations).mockResolvedValue([]);
    vi.mocked(repository.findLatestReview).mockResolvedValue({
      decision: 'rejected',
      reason: 'Needs a primary source',
      createdAt: new Date('2026-08-29T00:00:00.000Z'),
    });

    const result = await service.getAuthoringDetail('teacher_1', draftRow.id);

    expect(result.latestReview).toEqual({
      decision: 'rejected',
      reason: 'Needs a primary source',
      createdAt: '2026-08-29T00:00:00.000Z',
    });
  });

  describe('assertEditable (via patchContent)', () => {
    it('allows patching a draft item', async () => {
      vi.mocked(repository.findItemById).mockResolvedValue(draftRow);
      vi.mocked(repository.updateItem).mockResolvedValue({ ...draftRow, categoryId: 'cat-2' });
      vi.mocked(repository.listTranslations).mockResolvedValue([]);

      await expect(
        service.patchContent('teacher_1', draftRow.id, { categoryId: 'cat-2' }),
      ).resolves.toMatchObject({ id: draftRow.id });
    });

    it('allows patching a rejected item', async () => {
      const rejectedRow = { ...draftRow, status: 'rejected' as const };
      vi.mocked(repository.findItemById).mockResolvedValue(rejectedRow);
      vi.mocked(repository.updateItem).mockResolvedValue({ ...rejectedRow, status: 'draft' });
      vi.mocked(repository.listTranslations).mockResolvedValue([]);

      await expect(
        service.patchContent('teacher_1', rejectedRow.id, { categoryId: 'cat-2' }),
      ).resolves.toMatchObject({ status: 'draft' });
    });

    it.each(['in_review', 'archived'] as const)(
      'rejects patching a %s item with VALIDATION_FAILED',
      async (status) => {
        const row = { ...draftRow, status };
        vi.mocked(repository.findItemById).mockResolvedValue(row);

        await expect(
          service.patchContent('teacher_1', row.id, { categoryId: 'cat-2' }),
        ).rejects.toMatchObject({ code: ErrorCode.VALIDATION_FAILED });
        expect(repository.updateItem).not.toHaveBeenCalled();
      },
    );
  });

  // `03-ARCHITECTURE.md` § 2: "published --> in_review: teacher edits published item" —
  // editing a `published` item is now allowed, but the write must land in a
  // `content_revisions` snapshot, never in the live `content_items`/`content_translations`
  // rows (`assertEditable`'s JSDoc). These are the surgical, mock-level assertions; the
  // Testcontainers integration suite proves the end-to-end DB behaviour.
  describe('editing published content stages a revision instead of mutating live rows', () => {
    const publishedRow = {
      ...draftRow,
      status: 'published' as const,
      publishedAt: new Date('2026-01-02T00:00:00.000Z'),
    };

    it('patchContent never calls updateItem for a published item, and stages the patch via the buildSnapshot closure', async () => {
      vi.mocked(repository.findItemById).mockResolvedValue(publishedRow);
      vi.mocked(repository.listTranslations).mockResolvedValue([]);

      const result = await service.patchContent('teacher_1', publishedRow.id, {
        categoryId: 'cat-2',
      });

      expect(repository.updateItem).not.toHaveBeenCalled();
      expect(repository.stagePublishedEdit).toHaveBeenCalledWith(
        publishedRow.id,
        'teacher_1',
        expect.any(Function),
      );
      // `ContentRepository#stagePublishedEdit` now owns baseline resolution (the locked
      // read of either the pending revision or the live row) — the SERVICE's own
      // contribution is just this pure merge closure, so this exercises it directly
      // against a baseline the test controls, rather than asserting on a snapshot shape
      // the repository builds internally.
      const buildSnapshot = vi.mocked(repository.stagePublishedEdit).mock.calls[0]?.[2];
      const baseline: ContentRevisionSnapshot = {
        item: {
          categoryId: 'cat-old',
          coverMediaId: null,
          videoProvider: null,
          videoUrl: null,
          videoId: null,
          accessLevel: 'public',
          readingTimeMinutes: null,
        },
        translations: [],
      };
      expect(buildSnapshot?.(baseline)).toEqual({
        item: { ...baseline.item, categoryId: 'cat-2' },
        translations: [],
      });

      // The response reflects the UNCHANGED live row — `categoryId` stays the original,
      // not the just-requested `'cat-2'` — because nothing on `content_items` changed.
      expect(result.categoryId).toBe(publishedRow.categoryId);
      expect(result.status).toBe('published');
    });

    it('upsertTranslation never calls repository.upsertTranslation for a published item', async () => {
      vi.mocked(repository.findItemById).mockResolvedValue(publishedRow);
      vi.mocked(repository.slugTakenByOtherContent).mockResolvedValue(false);
      vi.mocked(repository.listTranslations).mockResolvedValue([]);

      const result = await service.upsertTranslation('teacher_1', publishedRow.id, 'uz', {
        title: 'New title',
        bodyJson: validBodyJson,
      });

      expect(repository.upsertTranslation).not.toHaveBeenCalled();
      expect(repository.stagePublishedEdit).toHaveBeenCalledTimes(1);
      // Live translations were empty and untouched — the response reflects that, not the
      // just-submitted title.
      expect(result.translations).toHaveLength(0);
    });

    it('deleteTranslation never calls repository.deleteTranslation for a published item', async () => {
      vi.mocked(repository.findItemById).mockResolvedValue(publishedRow);
      vi.mocked(repository.listTranslations).mockResolvedValue([]);

      await service.deleteTranslation('teacher_1', publishedRow.id, 'ru');

      expect(repository.deleteTranslation).not.toHaveBeenCalled();
      expect(repository.stagePublishedEdit).toHaveBeenCalledTimes(1);
    });
  });

  // MAJOR/CRITICAL fix, 2026-08-30 Opus review round 2: `ContentRepository
  // #stagePublishedEdit` now owns the whole locked read-baseline/merge/get-or-create-write
  // flow (findings 1 and 2), so its outcome is a discriminated union rather than a bare
  // `ContentRevisionRow | undefined` — `stageRevisionEdit` must react differently to
  // `race_lost` (retry once, from a fresh lock) than to `not_editable` (give up
  // immediately, a retry cannot change a row that no longer qualifies). This is the
  // deterministic, mock-level proof of that branching; the Testcontainers suite proves the
  // repository's own lock/gate against a real Postgres row (see the "gated update-in-place"
  // and "sequential edits under lock merge" integration tests).
  describe("stageRevisionEdit reacts to stagePublishedEdit's outcome (Opus review round 2)", () => {
    const publishedRow = {
      ...draftRow,
      status: 'published' as const,
      categoryId: 'cat-live-original',
      accessLevel: 'public' as const,
      publishedAt: new Date('2026-01-02T00:00:00.000Z'),
    };

    const stagedRevision = {
      id: 'rev_R2',
      contentId: publishedRow.id,
      revisionNo: 3,
      snapshot: { item: {}, translations: [] },
      status: 'in_review' as const,
      createdBy: 'teacher_1',
      createdAt: new Date(),
    };

    it('retries once, calling stagePublishedEdit a second time, when the first attempt reports race_lost', async () => {
      vi.mocked(repository.findItemById).mockResolvedValue(publishedRow);
      vi.mocked(repository.listTranslations).mockResolvedValue([]);
      vi.mocked(repository.stagePublishedEdit)
        .mockResolvedValueOnce({ outcome: 'race_lost' })
        .mockResolvedValueOnce({ outcome: 'staged', revision: stagedRevision });

      await service.patchContent('teacher_1', publishedRow.id, { categoryId: 'cat-teacher-edit' });

      expect(repository.stagePublishedEdit).toHaveBeenCalledTimes(2);
      // Both calls carry the SAME contentId/userId/closure shape — the retry re-invokes
      // the whole method from scratch rather than resuming mid-flight state, so a fresh
      // lock and a fresh baseline read happen entirely inside the repository's second call.
      expect(repository.stagePublishedEdit).toHaveBeenNthCalledWith(
        1,
        publishedRow.id,
        'teacher_1',
        expect.any(Function),
      );
      expect(repository.stagePublishedEdit).toHaveBeenNthCalledWith(
        2,
        publishedRow.id,
        'teacher_1',
        expect.any(Function),
      );
    });

    // Mutation-proof companion: proves the retry gives up after ONE more attempt rather
    // than looping forever.
    it('throws ALREADY_DECIDED when the retry also reports race_lost, without a third attempt', async () => {
      vi.mocked(repository.findItemById).mockResolvedValue(publishedRow);
      vi.mocked(repository.listTranslations).mockResolvedValue([]);
      vi.mocked(repository.stagePublishedEdit).mockResolvedValue({ outcome: 'race_lost' });

      await expect(
        service.patchContent('teacher_1', publishedRow.id, { categoryId: 'cat-teacher-edit' }),
      ).rejects.toMatchObject({ code: ErrorCode.ALREADY_DECIDED });

      expect(repository.stagePublishedEdit).toHaveBeenCalledTimes(2);
    });

    it('throws VALIDATION_FAILED/NOT_EDITABLE without retrying when the first attempt reports not_editable', async () => {
      vi.mocked(repository.findItemById).mockResolvedValue(publishedRow);
      vi.mocked(repository.listTranslations).mockResolvedValue([]);
      vi.mocked(repository.stagePublishedEdit).mockResolvedValue({ outcome: 'not_editable' });

      await expect(
        service.patchContent('teacher_1', publishedRow.id, { categoryId: 'cat-teacher-edit' }),
      ).rejects.toMatchObject({ code: ErrorCode.VALIDATION_FAILED });

      // A `not_editable` row cannot become editable by trying again — only ONE call.
      expect(repository.stagePublishedEdit).toHaveBeenCalledTimes(1);
    });

    it('throws VALIDATION_FAILED/NOT_EDITABLE (not ALREADY_DECIDED) when the RETRY reports not_editable', async () => {
      vi.mocked(repository.findItemById).mockResolvedValue(publishedRow);
      vi.mocked(repository.listTranslations).mockResolvedValue([]);
      vi.mocked(repository.stagePublishedEdit)
        .mockResolvedValueOnce({ outcome: 'race_lost' })
        .mockResolvedValueOnce({ outcome: 'not_editable' });

      await expect(
        service.patchContent('teacher_1', publishedRow.id, { categoryId: 'cat-teacher-edit' }),
      ).rejects.toMatchObject({ code: ErrorCode.VALIDATION_FAILED });

      expect(repository.stagePublishedEdit).toHaveBeenCalledTimes(2);
    });
  });

  describe('reopenIfRejected', () => {
    const rejectedRow = { ...draftRow, status: 'rejected' as const };

    it('patchContent moves a rejected item back to draft in the response', async () => {
      vi.mocked(repository.findItemById).mockResolvedValue(rejectedRow);
      vi.mocked(repository.updateItem).mockResolvedValue({ ...rejectedRow, status: 'draft' });
      vi.mocked(repository.listTranslations).mockResolvedValue([]);

      const result = await service.patchContent('teacher_1', rejectedRow.id, {
        categoryId: rejectedRow.categoryId,
      });

      expect(repository.updateItem).toHaveBeenCalledWith(
        rejectedRow.id,
        expect.objectContaining({ status: 'draft' }),
      );
      expect(result.status).toBe('draft');
    });

    it('upsertTranslation moves a rejected item back to draft in the response (re-fetches after reopening)', async () => {
      vi.mocked(repository.findItemById)
        .mockResolvedValueOnce(rejectedRow) // loadOwnedItem
        .mockResolvedValueOnce({ ...rejectedRow, status: 'draft' }); // post-reopen re-fetch
      vi.mocked(repository.updateItem).mockResolvedValue({ ...rejectedRow, status: 'draft' });
      vi.mocked(repository.slugTakenByOtherContent).mockResolvedValue(false);
      vi.mocked(repository.listTranslations).mockResolvedValue([]);

      const result = await service.upsertTranslation('teacher_1', rejectedRow.id, 'ru', {
        title: 'Title',
        bodyJson: validBodyJson,
      });

      expect(repository.updateItem).toHaveBeenCalledWith(rejectedRow.id, { status: 'draft' });
      expect(result.status).toBe('draft');
    });

    // MINOR-7 fix (2026-08-29): `reopenIfRejected` used to run before the slug
    // validation, so a `SLUG_TAKEN` failure still left the item flipped to `draft` even
    // though the write never happened. It now runs only after the write succeeds.
    it('upsertTranslation leaves a rejected item rejected when the slug is already taken', async () => {
      vi.mocked(repository.findItemById).mockResolvedValue(rejectedRow);
      vi.mocked(repository.slugTakenByOtherContent).mockResolvedValue(true);

      await expect(
        service.upsertTranslation('teacher_1', rejectedRow.id, 'ru', {
          title: 'Title',
          slug: 'taken-slug',
          bodyJson: validBodyJson,
        }),
      ).rejects.toMatchObject({ code: ErrorCode.SLUG_TAKEN });

      expect(repository.updateItem).not.toHaveBeenCalled();
      expect(repository.upsertTranslation).not.toHaveBeenCalled();
    });

    // Same fix, the other failure path into `repository.upsertTranslation` itself: a
    // DB-level unique-violation race caught by `isUniqueViolation`, not the pre-check.
    it('upsertTranslation leaves a rejected item rejected when the write hits a unique-violation race', async () => {
      vi.mocked(repository.findItemById).mockResolvedValue(rejectedRow);
      vi.mocked(repository.slugTakenByOtherContent).mockResolvedValue(false);
      const uniqueViolation = Object.assign(new Error('duplicate key'), { code: '23505' });
      vi.mocked(repository.upsertTranslation).mockRejectedValue(uniqueViolation);
      vi.mocked(repository.isUniqueViolation).mockReturnValue(true);

      await expect(
        service.upsertTranslation('teacher_1', rejectedRow.id, 'ru', {
          title: 'Title',
          bodyJson: validBodyJson,
        }),
      ).rejects.toMatchObject({ code: ErrorCode.SLUG_TAKEN });

      expect(repository.updateItem).not.toHaveBeenCalled();
    });

    it('deleteTranslation moves a rejected item back to draft in the response — regression for the stale-row bug', async () => {
      vi.mocked(repository.findItemById).mockResolvedValue(rejectedRow);
      vi.mocked(repository.updateItem).mockResolvedValue({ ...rejectedRow, status: 'draft' });
      vi.mocked(repository.deleteTranslation).mockResolvedValue(true);
      vi.mocked(repository.listTranslations).mockResolvedValue([]);

      const result = await service.deleteTranslation('teacher_1', rejectedRow.id, 'ru');

      expect(repository.updateItem).toHaveBeenCalledWith(rejectedRow.id, { status: 'draft' });
      // Before the fix, this returned the stale pre-reopen row — status 'rejected'.
      expect(result.status).toBe('draft');
    });
  });

  describe('publish()', () => {
    const inReviewRow = { ...draftRow, status: 'in_review' as const };

    it('throws NOT_FOUND when the item does not exist', async () => {
      vi.mocked(repository.findItemById).mockResolvedValue(undefined);

      await expect(service.publish('mod-1', inReviewRow.id)).rejects.toMatchObject({
        code: ErrorCode.NOT_FOUND,
      });
    });

    it('throws MISSING_TRANSLATION when the original-locale translation is missing', async () => {
      vi.mocked(repository.findItemById).mockResolvedValue(inReviewRow);
      vi.mocked(repository.findTranslation).mockResolvedValue(undefined);

      await expect(service.publish('mod-1', inReviewRow.id)).rejects.toMatchObject({
        code: ErrorCode.MISSING_TRANSLATION,
      });
    });

    // MAJOR fix (round 3, pool self-deadlock): every read `publish()` runs must carry the
    // caller's `executor` down to the repository — `findItemById`, `findTranslation` and
    // `listTranslations` all default to `this.dbClient.db` (the pool) when their
    // `executor` argument is `undefined`, so a call site that forgets to pass it through
    // silently checks out a second pool connection while `ModerationService#decide()`
    // still holds the first one open. Mutation-proof: dropping any one of these three
    // `TX` args below (reverting that call back to the pool default) fails this test.
    it('threads the caller-supplied executor into every read, not the pool', async () => {
      vi.mocked(repository.findItemById).mockResolvedValue(inReviewRow);
      vi.mocked(repository.findTranslation).mockResolvedValue({
        id: 'tr_1',
        contentId: inReviewRow.id,
        locale: 'uz',
        title: 'T',
        slug: 't',
        summary: null,
        bodyJson: validBodyJson,
        bodyHtml: '<p>Hello</p>',
        bodyText: 'Hello',
        titleNorm: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      vi.mocked(repository.publishItem).mockResolvedValue({
        ...inReviewRow,
        status: 'published',
      });
      vi.mocked(repository.listTranslations).mockResolvedValue([]);

      await service.publish('mod-1', inReviewRow.id, TX);

      expect(repository.findItemById).toHaveBeenCalledWith(inReviewRow.id, TX);
      expect(repository.findTranslation).toHaveBeenCalledWith(
        inReviewRow.id,
        inReviewRow.originalLocale,
        TX,
      );
      expect(repository.publishItem).toHaveBeenCalledWith(inReviewRow.id, expect.any(Date), TX);
      expect(repository.claimPendingRevision).toHaveBeenCalledWith(inReviewRow.id, 'published', TX);
      expect(repository.listTranslations).toHaveBeenCalledWith(inReviewRow.id, TX);
    });

    it('falls back to the pool (undefined executor) on a standalone call', async () => {
      vi.mocked(repository.findItemById).mockResolvedValue(inReviewRow);
      vi.mocked(repository.findTranslation).mockResolvedValue({
        id: 'tr_1',
        contentId: inReviewRow.id,
        locale: 'uz',
        title: 'T',
        slug: 't',
        summary: null,
        bodyJson: validBodyJson,
        bodyHtml: '<p>Hello</p>',
        bodyText: 'Hello',
        titleNorm: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      vi.mocked(repository.publishItem).mockResolvedValue({
        ...inReviewRow,
        status: 'published',
      });
      vi.mocked(repository.listTranslations).mockResolvedValue([]);

      await service.publish('mod-1', inReviewRow.id);

      expect(repository.findItemById).toHaveBeenCalledWith(inReviewRow.id, undefined);
      expect(repository.listTranslations).toHaveBeenCalledWith(inReviewRow.id, undefined);
    });
  });

  // Approve-side of `03-ARCHITECTURE.md` § 2's "published --> in_review: teacher edits
  // published item" — a decision on an already-`published` item is a published-edit
  // revision, not a first-time submission (`ContentRepository.publishItem` is never
  // reached for this branch).
  describe('publish() on an already-published item (published-edit revision approve)', () => {
    const publishedRow = { ...draftRow, status: 'published' as const };

    it('delegates to claimAndApplyPendingRevision, never touching publishItem', async () => {
      vi.mocked(repository.findItemById).mockResolvedValue(publishedRow);
      vi.mocked(repository.claimAndApplyPendingRevision).mockResolvedValue({
        ...publishedRow,
        categoryId: 'cat-new',
      });
      vi.mocked(repository.listTranslations).mockResolvedValue([]);

      const result = await service.publish('mod-1', publishedRow.id, TX);

      expect(repository.claimAndApplyPendingRevision).toHaveBeenCalledWith(publishedRow.id, TX);
      expect(repository.publishItem).not.toHaveBeenCalled();
      expect(result.categoryId).toBe('cat-new');
    });

    it('throws ALREADY_DECIDED when claimAndApplyPendingRevision finds nothing to apply', async () => {
      vi.mocked(repository.findItemById).mockResolvedValue(publishedRow);
      vi.mocked(repository.claimAndApplyPendingRevision).mockResolvedValue(undefined);

      await expect(service.publish('mod-1', publishedRow.id)).rejects.toMatchObject({
        code: ErrorCode.ALREADY_DECIDED,
      });
    });

    it('converts a unique-violation from the swap into SLUG_TAKEN', async () => {
      vi.mocked(repository.findItemById).mockResolvedValue(publishedRow);
      const pgUniqueError = Object.assign(new Error('duplicate key'), { code: '23505' });
      vi.mocked(repository.claimAndApplyPendingRevision).mockRejectedValue(pgUniqueError);
      vi.mocked(repository.isUniqueViolation).mockReturnValue(true);

      await expect(service.publish('mod-1', publishedRow.id)).rejects.toMatchObject({
        code: ErrorCode.SLUG_TAKEN,
      });
    });
  });

  describe('reject()', () => {
    const inReviewRow = { ...draftRow, status: 'in_review' as const };

    it('throws NOT_FOUND when the item does not exist', async () => {
      vi.mocked(repository.findItemById).mockResolvedValue(undefined);

      await expect(service.reject('mod-1', inReviewRow.id)).rejects.toMatchObject({
        code: ErrorCode.NOT_FOUND,
      });
    });

    // MAJOR-2 fix (2026-08-29): a separate `status !== 'in_review'` pre-check used to
    // throw `VALIDATION_FAILED`/`INVALID_TRANSITION` here — a second, timing-dependent
    // outcome alongside the atomic gate's `ALREADY_DECIDED` for the exact same race. Now
    // there is one gate and one outcome: `rejectItem`'s `WHERE status = 'in_review'`
    // predicate matches zero rows whether the item was never `in_review` or lost a race
    // to get there, and both map to the same `409 ALREADY_DECIDED` here.
    it('throws ALREADY_DECIDED (not a separate INVALID_TRANSITION) when status is not in_review', async () => {
      vi.mocked(repository.findItemById).mockResolvedValue(draftRow);
      vi.mocked(repository.rejectItem).mockResolvedValue(undefined);

      await expect(service.reject('mod-1', draftRow.id)).rejects.toMatchObject({
        code: ErrorCode.ALREADY_DECIDED,
      });
      expect(repository.rejectItem).toHaveBeenCalledWith(draftRow.id, undefined);
    });

    it('throws ALREADY_DECIDED when rejectItem matches zero rows (lost race)', async () => {
      vi.mocked(repository.findItemById).mockResolvedValue(inReviewRow);
      vi.mocked(repository.rejectItem).mockResolvedValue(undefined);

      await expect(service.reject('mod-1', inReviewRow.id)).rejects.toMatchObject({
        code: ErrorCode.ALREADY_DECIDED,
      });
    });

    it('returns the rejected item with its translations on success', async () => {
      vi.mocked(repository.findItemById).mockResolvedValue(inReviewRow);
      vi.mocked(repository.rejectItem).mockResolvedValue({ ...inReviewRow, status: 'rejected' });
      vi.mocked(repository.listTranslations).mockResolvedValue([
        {
          id: 'tr_1',
          contentId: inReviewRow.id,
          locale: 'uz',
          title: 'T',
          slug: 't',
          summary: null,
          bodyJson: validBodyJson,
          bodyHtml: '<p>Hello</p>',
          bodyText: 'Hello',
          titleNorm: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      ]);

      const result = await service.reject('mod-1', inReviewRow.id);

      expect(result.status).toBe('rejected');
      expect(result.id).toBe(inReviewRow.id);
      expect(result.translations).toHaveLength(1);
      expect(result.translations[0]?.locale).toBe('uz');
    });

    // Same MAJOR fix as `publish()` above — `reject()`'s `findItemById`/`listTranslations`
    // reads must ride the caller's transaction too.
    it('threads the caller-supplied executor into every read, not the pool', async () => {
      vi.mocked(repository.findItemById).mockResolvedValue(inReviewRow);
      vi.mocked(repository.rejectItem).mockResolvedValue({
        ...inReviewRow,
        status: 'rejected',
      });
      vi.mocked(repository.listTranslations).mockResolvedValue([]);

      await service.reject('mod-1', inReviewRow.id, TX);

      expect(repository.findItemById).toHaveBeenCalledWith(inReviewRow.id, TX);
      expect(repository.rejectItem).toHaveBeenCalledWith(inReviewRow.id, TX);
      expect(repository.claimPendingRevision).toHaveBeenCalledWith(inReviewRow.id, 'rejected', TX);
      expect(repository.listTranslations).toHaveBeenCalledWith(inReviewRow.id, TX);
    });
  });

  // Reject-side of the same published-edit path as the `publish()` describe block above.
  describe('reject() on an already-published item (published-edit revision reject)', () => {
    const publishedRow = { ...draftRow, status: 'published' as const };

    it('claims the pending revision as rejected and leaves content_items untouched', async () => {
      vi.mocked(repository.findItemById).mockResolvedValue(publishedRow);
      vi.mocked(repository.claimPendingRevision).mockResolvedValue({
        id: 'rev_1',
        contentId: publishedRow.id,
        revisionNo: 2,
        snapshot: { item: {}, translations: [] },
        status: 'rejected',
        createdBy: 'teacher_1',
        createdAt: new Date(),
      });
      vi.mocked(repository.listTranslations).mockResolvedValue([]);

      const result = await service.reject('mod-1', publishedRow.id, TX);

      expect(repository.claimPendingRevision).toHaveBeenCalledWith(publishedRow.id, 'rejected', TX);
      expect(repository.rejectItem).not.toHaveBeenCalled();
      expect(repository.claimAndApplyPendingRevision).not.toHaveBeenCalled();
      // The response is the row exactly as passed in — never mutated.
      expect(result.status).toBe('published');
      expect(result.categoryId).toBe(publishedRow.categoryId);
    });

    it('throws ALREADY_DECIDED when claimPendingRevision finds nothing pending', async () => {
      vi.mocked(repository.findItemById).mockResolvedValue(publishedRow);
      vi.mocked(repository.claimPendingRevision).mockResolvedValue(undefined);

      await expect(service.reject('mod-1', publishedRow.id)).rejects.toMatchObject({
        code: ErrorCode.ALREADY_DECIDED,
      });
    });
  });

  // MAJOR-2 fix, owner ruling 2026-08-30: `archiveItem`'s atomic `NOT EXISTS` gate refuses
  // to archive a `published` item with a pending `in_review` revision — `undefined` back
  // means the gate blocked it, mapped here to `409 REVISION_PENDING`
  // (`05-API.md` § Content — authoring). The Testcontainers suite proves the gate itself
  // against a real Postgres row; this is the mock-level assertion of the service's mapping.
  describe('archive()', () => {
    const publishedRow = { ...draftRow, status: 'published' as const };

    it('throws REVISION_PENDING when archiveItem is blocked by a pending revision', async () => {
      vi.mocked(repository.findItemById).mockResolvedValue(publishedRow);
      vi.mocked(repository.archiveItem).mockResolvedValue(undefined);

      await expect(service.archive('teacher_1', publishedRow.id)).rejects.toMatchObject({
        code: ErrorCode.REVISION_PENDING,
      });
      expect(repository.listTranslations).not.toHaveBeenCalled();
    });

    it('archives successfully when archiveItem returns the archived row', async () => {
      vi.mocked(repository.findItemById).mockResolvedValue(publishedRow);
      vi.mocked(repository.archiveItem).mockResolvedValue({
        ...publishedRow,
        status: 'archived',
      });
      vi.mocked(repository.listTranslations).mockResolvedValue([]);

      const result = await service.archive('teacher_1', publishedRow.id);

      expect(result.status).toBe('archived');
    });

    it('throws VALIDATION_FAILED without calling archiveItem when already archived', async () => {
      const archivedRow = { ...draftRow, status: 'archived' as const };
      vi.mocked(repository.findItemById).mockResolvedValue(archivedRow);

      await expect(service.archive('teacher_1', archivedRow.id)).rejects.toMatchObject({
        code: ErrorCode.VALIDATION_FAILED,
      });
      expect(repository.archiveItem).not.toHaveBeenCalled();
    });
  });

  // Owner ruling, 2026-08-30, finding 5: `softDelete` gets the SAME "any in_review
  // revision blocks it" gate `archive()` above uses — `softDeleteItem` returning
  // `undefined` means the gate refused it, mapped here to the same `409 REVISION_PENDING`.
  describe('softDelete()', () => {
    const publishedRow = { ...draftRow, status: 'published' as const };

    it('throws REVISION_PENDING when softDeleteItem is blocked by a pending revision', async () => {
      vi.mocked(repository.findItemById).mockResolvedValue(publishedRow);
      vi.mocked(repository.softDeleteItem).mockResolvedValue(undefined);

      await expect(service.softDelete('teacher_1', publishedRow.id)).rejects.toMatchObject({
        code: ErrorCode.REVISION_PENDING,
      });
    });

    it('succeeds when softDeleteItem returns the deleted row', async () => {
      vi.mocked(repository.findItemById).mockResolvedValue(publishedRow);
      vi.mocked(repository.softDeleteItem).mockResolvedValue({
        ...publishedRow,
        deletedAt: new Date(),
      });

      await expect(service.softDelete('teacher_1', publishedRow.id)).resolves.toBeUndefined();
    });
  });
});
