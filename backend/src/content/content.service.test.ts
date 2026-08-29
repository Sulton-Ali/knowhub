import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ErrorCode } from '@knowhub/contracts';

import { ContentService } from './content.service';
import type { ContentRepository } from './content.repository';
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
      findPendingRevision: vi.fn(async () => undefined),
      // Default: the update-in-place/insert succeeds (a defined row) — the specific
      // lost-race tests below override this per-call with `mockResolvedValueOnce`.
      upsertPendingRevisionSnapshot: vi.fn(async () => ({
        id: 'rev_default',
        contentId: 'unused',
        revisionNo: 1,
        snapshot: { item: {}, translations: [] },
        status: 'in_review' as const,
        createdBy: 'unused',
        createdAt: new Date(),
      })),
      claimPendingRevision: vi.fn(async () => undefined),
      applyRevisionSnapshot: vi.fn(),
      archiveItem: vi.fn(),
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

    it('patchContent never calls updateItem for a published item', async () => {
      vi.mocked(repository.findItemById).mockResolvedValue(publishedRow);
      vi.mocked(repository.findPendingRevision).mockResolvedValue(undefined);
      vi.mocked(repository.listTranslations).mockResolvedValue([]);
      vi.mocked(repository.upsertPendingRevisionSnapshot).mockResolvedValue({
        id: 'rev_1',
        contentId: publishedRow.id,
        revisionNo: 1,
        snapshot: {},
        status: 'in_review',
        createdBy: 'teacher_1',
        createdAt: new Date(),
      });

      const result = await service.patchContent('teacher_1', publishedRow.id, {
        categoryId: 'cat-2',
      });

      expect(repository.updateItem).not.toHaveBeenCalled();
      expect(repository.upsertPendingRevisionSnapshot).toHaveBeenCalledWith({
        contentId: publishedRow.id,
        existingRevisionId: undefined,
        snapshot: {
          item: {
            categoryId: 'cat-2',
            coverMediaId: publishedRow.coverMediaId,
            videoProvider: publishedRow.videoProvider,
            videoUrl: publishedRow.videoUrl,
            videoId: publishedRow.videoId,
            accessLevel: publishedRow.accessLevel,
            readingTimeMinutes: publishedRow.readingTimeMinutes,
          },
          translations: [],
        },
        createdBy: 'teacher_1',
      });
      // The response reflects the UNCHANGED live row — `categoryId` stays the original,
      // not the just-requested `'cat-2'` — because nothing on `content_items` changed.
      expect(result.categoryId).toBe(publishedRow.categoryId);
      expect(result.status).toBe('published');
    });

    it('patchContent reuses an existing pending revision instead of stacking a new one', async () => {
      vi.mocked(repository.findItemById).mockResolvedValue(publishedRow);
      vi.mocked(repository.findPendingRevision).mockResolvedValue({
        id: 'rev_existing',
        contentId: publishedRow.id,
        revisionNo: 3,
        snapshot: {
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
        },
        status: 'in_review',
        createdBy: 'teacher_1',
        createdAt: new Date(),
      });
      vi.mocked(repository.listTranslations).mockResolvedValue([]);

      await service.patchContent('teacher_1', publishedRow.id, { categoryId: 'cat-3' });

      expect(repository.upsertPendingRevisionSnapshot).toHaveBeenCalledWith(
        expect.objectContaining({ existingRevisionId: 'rev_existing' }),
      );
    });

    it('upsertTranslation never calls repository.upsertTranslation for a published item', async () => {
      vi.mocked(repository.findItemById).mockResolvedValue(publishedRow);
      vi.mocked(repository.slugTakenByOtherContent).mockResolvedValue(false);
      vi.mocked(repository.findPendingRevision).mockResolvedValue(undefined);
      vi.mocked(repository.listTranslations).mockResolvedValue([]);

      const result = await service.upsertTranslation('teacher_1', publishedRow.id, 'uz', {
        title: 'New title',
        bodyJson: validBodyJson,
      });

      expect(repository.upsertTranslation).not.toHaveBeenCalled();
      expect(repository.upsertPendingRevisionSnapshot).toHaveBeenCalledTimes(1);
      // Live translations were empty and untouched — the response reflects that, not the
      // just-submitted title.
      expect(result.translations).toHaveLength(0);
    });

    it('deleteTranslation never calls repository.deleteTranslation for a published item', async () => {
      vi.mocked(repository.findItemById).mockResolvedValue(publishedRow);
      vi.mocked(repository.findPendingRevision).mockResolvedValue(undefined);
      vi.mocked(repository.listTranslations).mockResolvedValue([]);

      await service.deleteTranslation('teacher_1', publishedRow.id, 'ru');

      expect(repository.deleteTranslation).not.toHaveBeenCalled();
      expect(repository.upsertPendingRevisionSnapshot).toHaveBeenCalledTimes(1);
    });
  });

  // CRITICAL fix, 2026-08-30: `upsertPendingRevisionSnapshot`'s update-in-place branch is
  // gated `WHERE id = … AND status = 'in_review'` and returns `undefined` when the
  // revision it targeted was decided concurrently (a moderator's `claimPendingRevision`
  // landed first). `stageRevisionEdit` must react to that `undefined` by re-running the
  // whole staging flow against a FRESH baseline exactly once, never by silently inserting
  // the stale merge. This is the deterministic, mock-level half of the fix's proof — the
  // Testcontainers suite proves the repository's own gate and byte-for-byte snapshot
  // preservation against a real Postgres row.
  describe('stageRevisionEdit retries once against a concurrent moderator decision (CRITICAL fix, 2026-08-30)', () => {
    const publishedRow = {
      ...draftRow,
      status: 'published' as const,
      categoryId: 'cat-live-original',
      accessLevel: 'public' as const,
      publishedAt: new Date('2026-01-02T00:00:00.000Z'),
    };

    const staleSnapshot = {
      item: {
        categoryId: 'cat-live-original',
        coverMediaId: null,
        videoProvider: null,
        videoUrl: null,
        videoId: null,
        accessLevel: 'public' as const,
        readingTimeMinutes: null,
      },
      translations: [],
    };

    const staleRevision = {
      id: 'rev_R1',
      contentId: publishedRow.id,
      revisionNo: 2,
      snapshot: staleSnapshot,
      status: 'in_review' as const,
      createdBy: 'teacher_1',
      createdAt: new Date(),
    };

    it('re-stages the edit against the freshly-decided live baseline, in a brand-new revision, when the first attempt loses the race', async () => {
      vi.mocked(repository.findItemById)
        .mockResolvedValueOnce(publishedRow) // loadOwnedItem, the request's own read
        .mockResolvedValueOnce({
          // stageRevisionEdit's retry re-read — reflects what the moderator's concurrent
          // approve just swapped into the live row (`accessLevel` changed, `categoryId`
          // untouched by that particular edit).
          ...publishedRow,
          accessLevel: 'registered' as const,
        });
      vi.mocked(repository.findPendingRevision)
        .mockResolvedValueOnce(staleRevision) // first baseline read: R1 still looks pending
        .mockResolvedValueOnce(undefined); // retry's baseline read: R1 was just decided
      vi.mocked(repository.listTranslations).mockResolvedValue([]);
      vi.mocked(repository.upsertPendingRevisionSnapshot)
        .mockResolvedValueOnce(undefined) // lost race: R1 no longer `in_review`
        .mockResolvedValueOnce({
          id: 'rev_R2',
          contentId: publishedRow.id,
          revisionNo: 3,
          snapshot: { item: {}, translations: [] },
          status: 'in_review',
          createdBy: 'teacher_1',
          createdAt: new Date(),
        });

      await service.patchContent('teacher_1', publishedRow.id, { categoryId: 'cat-teacher-edit' });

      expect(repository.upsertPendingRevisionSnapshot).toHaveBeenCalledTimes(2);
      expect(repository.upsertPendingRevisionSnapshot).toHaveBeenNthCalledWith(1, {
        contentId: publishedRow.id,
        existingRevisionId: 'rev_R1',
        snapshot: {
          item: { ...staleSnapshot.item, categoryId: 'cat-teacher-edit' },
          translations: [],
        },
        createdBy: 'teacher_1',
      });
      // The retry starts a BRAND-NEW revision (`existingRevisionId: undefined` — never a
      // second attempt at `rev_R1`) and merges the SAME edit onto the FRESH baseline:
      // `accessLevel: 'registered'` is what the moderator just approved, not `staleSnapshot`
      // .item's `'public'` — proof the retry actually re-read live state rather than
      // reusing the stale merge.
      expect(repository.upsertPendingRevisionSnapshot).toHaveBeenNthCalledWith(2, {
        contentId: publishedRow.id,
        existingRevisionId: undefined,
        snapshot: {
          item: {
            categoryId: 'cat-teacher-edit',
            coverMediaId: null,
            videoProvider: null,
            videoUrl: null,
            videoId: null,
            accessLevel: 'registered',
            readingTimeMinutes: null,
          },
          translations: [],
        },
        createdBy: 'teacher_1',
      });
    });

    // Mutation-proof companion: if `stageRevisionEdit` retried against the SAME stale
    // baseline instead of re-reading, this test would still pass (it does not distinguish
    // a lucky match from a real re-read) — the previous test's `accessLevel` assertion is
    // what catches that regression. This test instead proves the retry gives up after ONE
    // more attempt rather than looping forever.
    it('throws ALREADY_DECIDED when the retry also loses the race, without a third attempt', async () => {
      vi.mocked(repository.findItemById)
        .mockResolvedValueOnce(publishedRow)
        .mockResolvedValueOnce({ ...publishedRow, accessLevel: 'registered' as const });
      vi.mocked(repository.findPendingRevision)
        .mockResolvedValueOnce(staleRevision)
        .mockResolvedValueOnce(undefined);
      vi.mocked(repository.listTranslations).mockResolvedValue([]);
      vi.mocked(repository.upsertPendingRevisionSnapshot).mockResolvedValue(undefined);

      await expect(
        service.patchContent('teacher_1', publishedRow.id, { categoryId: 'cat-teacher-edit' }),
      ).rejects.toMatchObject({ code: ErrorCode.ALREADY_DECIDED });

      expect(repository.upsertPendingRevisionSnapshot).toHaveBeenCalledTimes(2);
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
    const snapshot = {
      item: {
        categoryId: 'cat-new',
        coverMediaId: null,
        videoProvider: null,
        videoUrl: null,
        videoId: null,
        accessLevel: 'public',
        readingTimeMinutes: null,
      },
      translations: [],
    };

    it('claims the pending revision and applies its snapshot, never touching publishItem', async () => {
      vi.mocked(repository.findItemById).mockResolvedValue(publishedRow);
      vi.mocked(repository.claimPendingRevision).mockResolvedValue({
        id: 'rev_1',
        contentId: publishedRow.id,
        revisionNo: 2,
        snapshot,
        status: 'published',
        createdBy: 'teacher_1',
        createdAt: new Date(),
      });
      vi.mocked(repository.applyRevisionSnapshot).mockResolvedValue({
        ...publishedRow,
        categoryId: 'cat-new',
      });
      vi.mocked(repository.listTranslations).mockResolvedValue([]);

      const result = await service.publish('mod-1', publishedRow.id, TX);

      expect(repository.claimPendingRevision).toHaveBeenCalledWith(
        publishedRow.id,
        'published',
        TX,
      );
      expect(repository.applyRevisionSnapshot).toHaveBeenCalledWith(publishedRow.id, snapshot, TX);
      expect(repository.publishItem).not.toHaveBeenCalled();
      expect(result.categoryId).toBe('cat-new');
    });

    it('throws ALREADY_DECIDED when claimPendingRevision finds nothing pending', async () => {
      vi.mocked(repository.findItemById).mockResolvedValue(publishedRow);
      vi.mocked(repository.claimPendingRevision).mockResolvedValue(undefined);

      await expect(service.publish('mod-1', publishedRow.id)).rejects.toMatchObject({
        code: ErrorCode.ALREADY_DECIDED,
      });
      expect(repository.applyRevisionSnapshot).not.toHaveBeenCalled();
    });

    it('converts a unique-violation from the swap into SLUG_TAKEN', async () => {
      vi.mocked(repository.findItemById).mockResolvedValue(publishedRow);
      vi.mocked(repository.claimPendingRevision).mockResolvedValue({
        id: 'rev_1',
        contentId: publishedRow.id,
        revisionNo: 2,
        snapshot,
        status: 'published',
        createdBy: 'teacher_1',
        createdAt: new Date(),
      });
      const pgUniqueError = Object.assign(new Error('duplicate key'), { code: '23505' });
      vi.mocked(repository.applyRevisionSnapshot).mockRejectedValue(pgUniqueError);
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
      expect(repository.applyRevisionSnapshot).not.toHaveBeenCalled();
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
});
