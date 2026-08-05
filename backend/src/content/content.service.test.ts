import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ErrorCode } from '@knowhub/contracts';

import { ContentService } from './content.service';
import type { ContentRepository } from './content.repository';
import type { MediaRepository } from '../media/media.repository';

const validBodyJson = {
  type: 'doc',
  content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Hello' }] }],
};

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
      listItemsByAuthor: vi.fn(),
      insertItem: vi.fn(),
      updateItem: vi.fn(),
      listTranslations: vi.fn(),
      findTranslation: vi.fn(),
      upsertTranslation: vi.fn(),
      deleteTranslation: vi.fn(),
      slugTakenByOtherContent: vi.fn(),
      nextRevisionNo: vi.fn(),
      insertRevision: vi.fn(),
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
});
