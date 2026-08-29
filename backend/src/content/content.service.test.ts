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

    it.each(['in_review', 'published', 'archived'] as const)(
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
      expect(repository.listTranslations).toHaveBeenCalledWith(inReviewRow.id, TX);
    });
  });
});
