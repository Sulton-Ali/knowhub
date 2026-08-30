import { ConfigService } from '@nestjs/config';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ErrorCode } from '@knowhub/contracts';

import type { Env } from '../config/env.schema';
import type { MediaRepository } from '../media/media.repository';
import { ContentMediaService } from './content-media.service';
import type { ContentMediaRepository, ContentMediaRow } from './content-media.repository';
import type { ContentRepository } from './content.repository';

const contentId = '01927e1a-0000-7000-8000-000000000201';
const ownerId = 'teacher-owner';
const otherUserId = 'teacher-other';
const mediaIdA = '01927e1a-0000-7000-8000-000000000301';
const mediaIdB = '01927e1a-0000-7000-8000-000000000302';

const baseRow = {
  id: contentId,
  type: 'photo_gallery' as const,
  authorId: ownerId,
  categoryId: '01927e1a-0000-7000-8000-000000000401',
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

const readyAsset = {
  id: mediaIdA,
  ownerId,
  objectKey: `objects/original/${mediaIdA}`,
  mimeType: 'image/jpeg',
  byteSize: 1024,
  width: 800,
  height: 600,
  blurhash: 'hash',
  checksum: 'a'.repeat(64),
  status: 'ready' as const,
  failureReason: null,
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
};

describe('ContentMediaService', () => {
  let contentMediaRepository: ContentMediaRepository;
  let contentRepository: ContentRepository;
  let mediaRepository: MediaRepository;
  let config: ConfigService<Env, true>;
  let service: ContentMediaService;

  beforeEach(() => {
    contentMediaRepository = {
      listByContentId: vi.fn(async () => []),
      replaceGallery: vi.fn(async () => undefined),
    } as unknown as ContentMediaRepository;

    contentRepository = {
      findItemById: vi.fn(async () => baseRow),
      updateItem: vi.fn(async () => baseRow),
      listReadyCoverVariantsForMediaIds: vi.fn(async () => []),
    } as unknown as ContentRepository;

    mediaRepository = {
      findAssetById: vi.fn(async () => readyAsset),
    } as unknown as MediaRepository;

    config = {
      get: vi.fn(() => 'http://cdn.example/knowhub-media'),
    } as unknown as ConfigService<Env, true>;

    service = new ContentMediaService(
      contentMediaRepository,
      contentRepository,
      mediaRepository,
      config,
    );
  });

  describe('replaceGallery', () => {
    it('throws NOT_FOUND when the content item does not exist', async () => {
      vi.mocked(contentRepository.findItemById).mockResolvedValue(undefined);

      await expect(service.replaceGallery(ownerId, contentId, { items: [] })).rejects.toMatchObject(
        { code: ErrorCode.NOT_FOUND },
      );
    });

    it('throws NOT_OWNER when the caller is not the author', async () => {
      await expect(
        service.replaceGallery(otherUserId, contentId, { items: [] }),
      ).rejects.toMatchObject({ code: ErrorCode.NOT_OWNER });
    });

    it.each(['in_review', 'published', 'archived'] as const)(
      'throws VALIDATION_FAILED/NOT_EDITABLE when status is %s',
      async (status) => {
        vi.mocked(contentRepository.findItemById).mockResolvedValue({ ...baseRow, status });

        await expect(
          service.replaceGallery(ownerId, contentId, { items: [] }),
        ).rejects.toMatchObject({
          code: ErrorCode.VALIDATION_FAILED,
          details: { fields: [{ path: 'status', code: 'NOT_EDITABLE' }] },
        });
      },
    );

    it('allows a rejected item and reopens it to draft on success', async () => {
      vi.mocked(contentRepository.findItemById).mockResolvedValue({
        ...baseRow,
        status: 'rejected',
      });

      await service.replaceGallery(ownerId, contentId, { items: [] });

      expect(contentRepository.updateItem).toHaveBeenCalledWith(contentId, { status: 'draft' });
    });

    it('does not touch status when already draft', async () => {
      await service.replaceGallery(ownerId, contentId, { items: [] });

      expect(contentRepository.updateItem).not.toHaveBeenCalled();
    });

    it('throws VALIDATION_FAILED/DUPLICATE_MEDIA_ID when a mediaId repeats', async () => {
      await expect(
        service.replaceGallery(ownerId, contentId, {
          items: [{ mediaId: mediaIdA }, { mediaId: mediaIdA }],
        }),
      ).rejects.toMatchObject({
        code: ErrorCode.VALIDATION_FAILED,
        details: { fields: [{ path: 'items', code: 'DUPLICATE_MEDIA_ID' }] },
      });
      expect(contentMediaRepository.replaceGallery).not.toHaveBeenCalled();
    });

    it('throws NOT_FOUND when a mediaId has no asset', async () => {
      vi.mocked(mediaRepository.findAssetById).mockResolvedValue(undefined);

      await expect(
        service.replaceGallery(ownerId, contentId, { items: [{ mediaId: mediaIdA }] }),
      ).rejects.toMatchObject({ code: ErrorCode.NOT_FOUND });
    });

    it('throws VALIDATION_FAILED/INVALID_MEDIA when the asset is owned by someone else', async () => {
      vi.mocked(mediaRepository.findAssetById).mockResolvedValue({
        ...readyAsset,
        ownerId: otherUserId,
      });

      await expect(
        service.replaceGallery(ownerId, contentId, { items: [{ mediaId: mediaIdA }] }),
      ).rejects.toMatchObject({
        code: ErrorCode.VALIDATION_FAILED,
        details: { fields: [{ path: 'items[0].mediaId', code: 'INVALID_MEDIA' }] },
      });
    });

    it('throws VALIDATION_FAILED/MEDIA_NOT_READY when the asset is still pending', async () => {
      vi.mocked(mediaRepository.findAssetById).mockResolvedValue({
        ...readyAsset,
        status: 'pending',
      });

      await expect(
        service.replaceGallery(ownerId, contentId, { items: [{ mediaId: mediaIdA }] }),
      ).rejects.toMatchObject({
        code: ErrorCode.VALIDATION_FAILED,
        details: { fields: [{ path: 'items[0].mediaId', code: 'MEDIA_NOT_READY' }] },
      });
    });

    it('replaces the gallery with server-derived sortOrder and defaults a missing caption to {}', async () => {
      vi.mocked(mediaRepository.findAssetById).mockImplementation(
        async (id: string) => ({ ...readyAsset, id }) as never,
      );

      await service.replaceGallery(ownerId, contentId, {
        items: [{ mediaId: mediaIdA, caption: { uz: 'Birinchi' } }, { mediaId: mediaIdB }],
      });

      expect(contentMediaRepository.replaceGallery).toHaveBeenCalledWith(contentId, [
        { mediaId: mediaIdA, caption: { uz: 'Birinchi' } },
        { mediaId: mediaIdB, caption: {} },
      ]);
    });
  });

  describe('hydrateGallery', () => {
    it('returns an empty array without querying variants when there are no rows', async () => {
      const gallery = await service.hydrateGallery(contentId);

      expect(gallery).toEqual([]);
      expect(contentRepository.listReadyCoverVariantsForMediaIds).not.toHaveBeenCalled();
    });

    it('omits a row whose asset has no ready variant and hydrates the rest', async () => {
      const rows: ContentMediaRow[] = [
        { contentId, mediaId: mediaIdA, sortOrder: 0, caption: { uz: 'A' } },
        { contentId, mediaId: mediaIdB, sortOrder: 1, caption: {} },
      ];
      vi.mocked(contentMediaRepository.listByContentId).mockResolvedValue(rows);
      vi.mocked(contentRepository.listReadyCoverVariantsForMediaIds).mockResolvedValue([
        { mediaId: mediaIdA, blurhash: 'hash', label: 'md', format: 'avif' },
      ]);

      const gallery = await service.hydrateGallery(contentId);

      expect(gallery).toEqual([
        {
          mediaId: mediaIdA,
          sortOrder: 0,
          blurhash: 'hash',
          variants: [
            {
              label: 'md',
              format: 'avif',
              url: 'http://cdn.example/knowhub-media/objects/variants/' + mediaIdA + '/md.avif',
            },
          ],
          caption: { uz: 'A' },
        },
      ]);
    });
  });
});
