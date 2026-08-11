import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { DbExecutor } from '../audit/audit.repository';
import { MultiChoiceNoCorrectOptionsError } from './attempts-domain.error';
import { AttemptsMarkingService } from './attempts-marking.service';
import type { AttemptsShortAnswerMarkingRepository } from './attempts-short-answer-marking.repository';

const FAKE_EXECUTOR = {} as DbExecutor;

describe('AttemptsMarkingService', () => {
  let shortAnswerRepository: AttemptsShortAnswerMarkingRepository;
  let service: AttemptsMarkingService;

  beforeEach(() => {
    shortAnswerRepository = {
      matchShortAnswer: vi.fn(),
    } as unknown as AttemptsShortAnswerMarkingRepository;
    service = new AttemptsMarkingService(shortAnswerRepository);
  });

  it('single_choice: dispatches to the pure option-based formula, never touches the DB', async () => {
    const result = await service.markQuestion(FAKE_EXECUTOR, {
      attemptQuestionId: 'aq-1',
      questionType: 'single_choice',
      pointsPossible: 5,
      correctOptionIds: ['a'],
      selectedOptionIds: ['a'],
      textAnswer: null,
    });
    expect(result).toEqual({ pointsAwarded: 5, isCorrect: true });
    expect(shortAnswerRepository.matchShortAnswer).not.toHaveBeenCalled();
  });

  it('multi_choice: dispatches to the partial-credit formula', async () => {
    const result = await service.markQuestion(FAKE_EXECUTOR, {
      attemptQuestionId: 'aq-1',
      questionType: 'multi_choice',
      pointsPossible: 3,
      correctOptionIds: ['a', 'b', 'c'],
      selectedOptionIds: ['a', 'b'],
      textAnswer: null,
    });
    expect(result).toEqual({ pointsAwarded: 2, isCorrect: false });
  });

  it('multi_choice with zero correct options propagates MultiChoiceNoCorrectOptionsError, not a swallowed 0', async () => {
    await expect(
      service.markQuestion(FAKE_EXECUTOR, {
        attemptQuestionId: 'aq-1',
        questionType: 'multi_choice',
        pointsPossible: 3,
        correctOptionIds: [],
        selectedOptionIds: ['a'],
        textAnswer: null,
      }),
    ).rejects.toBeInstanceOf(MultiChoiceNoCorrectOptionsError);
  });

  it('short_answer: NULL text_answer scores 0 without ever calling the SQL match', async () => {
    const result = await service.markQuestion(FAKE_EXECUTOR, {
      attemptQuestionId: 'aq-1',
      questionType: 'short_answer',
      pointsPossible: 4,
      correctOptionIds: [],
      selectedOptionIds: [],
      textAnswer: null,
    });
    expect(result).toEqual({ pointsAwarded: 0, isCorrect: false });
    expect(shortAnswerRepository.matchShortAnswer).not.toHaveBeenCalled();
  });

  it('short_answer: empty-string text_answer scores 0 without ever calling the SQL match', async () => {
    const result = await service.markQuestion(FAKE_EXECUTOR, {
      attemptQuestionId: 'aq-1',
      questionType: 'short_answer',
      pointsPossible: 4,
      correctOptionIds: [],
      selectedOptionIds: [],
      textAnswer: '',
    });
    expect(result).toEqual({ pointsAwarded: 0, isCorrect: false });
    expect(shortAnswerRepository.matchShortAnswer).not.toHaveBeenCalled();
  });

  it('short_answer: whitespace-only text_answer scores 0 without ever calling the SQL match', async () => {
    const result = await service.markQuestion(FAKE_EXECUTOR, {
      attemptQuestionId: 'aq-1',
      questionType: 'short_answer',
      pointsPossible: 4,
      correctOptionIds: [],
      selectedOptionIds: [],
      textAnswer: '   ',
    });
    expect(result).toEqual({ pointsAwarded: 0, isCorrect: false });
    expect(shortAnswerRepository.matchShortAnswer).not.toHaveBeenCalled();
  });

  it('short_answer: tab/newline-only text_answer scores 0 without ever calling the SQL match', async () => {
    const result = await service.markQuestion(FAKE_EXECUTOR, {
      attemptQuestionId: 'aq-1',
      questionType: 'short_answer',
      pointsPossible: 4,
      correctOptionIds: [],
      selectedOptionIds: [],
      textAnswer: '\t\n',
    });
    expect(result).toEqual({ pointsAwarded: 0, isCorrect: false });
    expect(shortAnswerRepository.matchShortAnswer).not.toHaveBeenCalled();
  });

  it('short_answer: a real answer delegates to the SQL match and awards full points all-or-nothing on a hit', async () => {
    vi.mocked(shortAnswerRepository.matchShortAnswer).mockResolvedValue(true);

    const result = await service.markQuestion(FAKE_EXECUTOR, {
      attemptQuestionId: 'aq-1',
      questionType: 'short_answer',
      pointsPossible: 4,
      correctOptionIds: [],
      selectedOptionIds: [],
      textAnswer: 'Parij',
    });

    expect(result).toEqual({ pointsAwarded: 4, isCorrect: true });
    expect(shortAnswerRepository.matchShortAnswer).toHaveBeenCalledWith(
      FAKE_EXECUTOR,
      'aq-1',
      'Parij',
    );
  });

  it('short_answer: a miss awards 0, all-or-nothing — no partial credit for short_answer', async () => {
    vi.mocked(shortAnswerRepository.matchShortAnswer).mockResolvedValue(false);

    const result = await service.markQuestion(FAKE_EXECUTOR, {
      attemptQuestionId: 'aq-1',
      questionType: 'short_answer',
      pointsPossible: 4,
      correctOptionIds: [],
      selectedOptionIds: [],
      textAnswer: 'London',
    });

    expect(result).toEqual({ pointsAwarded: 0, isCorrect: false });
  });
});
