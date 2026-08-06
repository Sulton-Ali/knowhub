import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ErrorCode } from '@knowhub/contracts';

import { AssessmentService } from './assessment.service';
import type { AssessmentRepository } from './assessment.repository';

describe('AssessmentService', () => {
  let repository: AssessmentRepository;
  let service: AssessmentService;

  const bankRow = {
    id: '11111111-1111-4111-8111-111111111111',
    ownerId: 'teacher_1',
    categoryId: '22222222-2222-4222-8222-222222222222',
    name: 'Bank A',
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
  };

  const questionRow = {
    id: '33333333-3333-4333-8333-333333333333',
    bankId: bankRow.id,
    authorId: 'teacher_1',
    type: 'single_choice' as const,
    difficulty: 'medium' as const,
    points: 1,
    isActive: true,
    timesAnswered: 0,
    timesCorrect: 0,
    createdAt: new Date('2026-01-02T00:00:00.000Z'),
  };

  beforeEach(() => {
    repository = {
      findBankById: vi.fn(),
      insertBank: vi.fn(),
      listBanksPaginated: vi.fn(),
      findQuestionById: vi.fn(),
      insertQuestionWithNested: vi.fn(),
      listQuestionsByBankPaginated: vi.fn(),
      listTranslationsForQuestionIds: vi.fn(),
      listAuthoringTranslationsForQuestionIds: vi.fn(),
      listOptionsForQuestionIds: vi.fn(),
      listOptionTranslationsForOptionIds: vi.fn(),
      listShortAnswerKeysForQuestionIds: vi.fn(),
      updateQuestionFields: vi.fn(),
      upsertQuestionTranslationPatches: vi.fn(),
      replaceQuestionOptions: vi.fn(),
      replaceShortAnswerKeys: vi.fn(),
      deleteQuestion: vi.fn(),
      findQuestionsForAttemptByIds: vi.fn(),
    } as unknown as AssessmentRepository;

    service = new AssessmentService(repository);
  });

  it('throws NOT_OWNER when bank owner differs from caller', async () => {
    vi.mocked(repository.findBankById).mockResolvedValue(bankRow);

    await expect(
      service.createQuestion('other_teacher', bankRow.id, {
        type: 'single_choice',
        difficulty: 'easy',
        points: 1,
        translations: [{ locale: 'uz', prompt: 'Q?' }],
        options: [
          {
            sortOrder: 0,
            isCorrect: true,
            translations: [{ locale: 'uz', text: 'A' }],
          },
          {
            sortOrder: 1,
            isCorrect: false,
            translations: [{ locale: 'uz', text: 'B' }],
          },
        ],
      }),
    ).rejects.toMatchObject({ code: ErrorCode.NOT_OWNER });
  });

  it('rejects single_choice with zero correct options', async () => {
    vi.mocked(repository.findBankById).mockResolvedValue(bankRow);

    await expect(
      service.createQuestion('teacher_1', bankRow.id, {
        type: 'single_choice',
        difficulty: 'easy',
        points: 1,
        translations: [{ locale: 'uz', prompt: 'Q?' }],
        options: [
          {
            sortOrder: 0,
            isCorrect: false,
            translations: [{ locale: 'uz', text: 'A' }],
          },
          {
            sortOrder: 1,
            isCorrect: false,
            translations: [{ locale: 'uz', text: 'B' }],
          },
        ],
      }),
    ).rejects.toMatchObject({ code: ErrorCode.VALIDATION_FAILED });
  });

  it('rejects patch options on short_answer question', async () => {
    vi.mocked(repository.findQuestionById).mockResolvedValue({
      ...questionRow,
      type: 'short_answer',
    });
    vi.mocked(repository.findBankById).mockResolvedValue(bankRow);

    await expect(
      service.patchQuestion('teacher_1', questionRow.id, {
        options: [
          {
            sortOrder: 0,
            isCorrect: true,
            translations: [{ locale: 'uz', text: 'A' }],
          },
        ],
      }),
    ).rejects.toMatchObject({ code: ErrorCode.VALIDATION_FAILED });
  });
});
