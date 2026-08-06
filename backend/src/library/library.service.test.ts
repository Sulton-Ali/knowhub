import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ErrorCode } from '@knowhub/contracts';

import { AuthzService } from '../auth/guards/authz.service';
import { throwLibraryDomainError } from './library-domain.error';
import { LibraryRepository } from './library.repository';
import { LibraryService } from './library.service';

describe('LibraryService', () => {
  const repository = {
    insertItemWithTranslations: vi.fn(),
    isUrlHashUniqueViolation: vi.fn(),
    listTranslations: vi.fn(),
  } as unknown as LibraryRepository;

  const authz = {
    satisfiesRoleRequirement: vi.fn(),
  } as unknown as AuthzService;

  const service = new LibraryService(repository, authz);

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

    const patchService = new LibraryService(patchRepository, patchAuthz);

    beforeEach(() => {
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

    it('allows moderators to set status from the patch body', async () => {
      vi.mocked(patchAuthz.satisfiesRoleRequirement).mockImplementation(async (_userId, role) => {
        return role === 'moderator';
      });

      await patchService.patchItem('mod-id', itemId, { status: 'published' }, 'uz');
      expect(patchRepository.patchItemWithSearchOutbox).toHaveBeenCalledWith(
        baseRow,
        { status: 'published' },
        [],
      );
    });
  });
});

describe('throwLibraryDomainError', () => {
  it('throws duck-typed domain errors', () => {
    expect(() => throwLibraryDomainError(ErrorCode.NOT_FOUND)).toThrowError(
      expect.objectContaining({ code: ErrorCode.NOT_FOUND }),
    );
  });
});
