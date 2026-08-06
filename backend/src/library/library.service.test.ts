import { describe, expect, it, vi } from 'vitest';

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
});

describe('throwLibraryDomainError', () => {
  it('throws duck-typed domain errors', () => {
    expect(() => throwLibraryDomainError(ErrorCode.NOT_FOUND)).toThrowError(
      expect.objectContaining({ code: ErrorCode.NOT_FOUND }),
    );
  });
});
