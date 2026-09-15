import { render, screen } from '@testing-library/react-native';
import { I18nextProvider } from 'react-i18next';

// See `test-intro-screen.test.tsx`'s identical comment.
jest.mock('../config', () => ({
  API_URL: 'http://localhost:3000',
  WEB_URL: 'http://localhost:4200',
}));

import i18n from '../i18n';
import AttemptReviewScreen from '../../app/attempts/[id]/review';
import { AttemptsApiError } from '../api/attempts';

const mockUseLocalSearchParams = jest.fn();
jest.mock('expo-router', () => ({
  router: { push: jest.fn(), replace: jest.fn() },
  useLocalSearchParams: () => mockUseLocalSearchParams(),
  Stack: { Screen: () => null },
}));

const mockUseAttemptReview = jest.fn();
jest.mock('../api/attempts', () => ({
  ...jest.requireActual('../api/attempts'),
  useAttemptReview: (...args: unknown[]) => mockUseAttemptReview(...args),
}));

function renderScreen() {
  return render(
    <I18nextProvider i18n={i18n}>
      <AttemptReviewScreen />
    </I18nextProvider>,
  );
}

const REVIEW_WITH_ANSWERS = {
  attemptId: 'attempt-1',
  status: 'submitted',
  scorePercent: 66.67,
  pointsAwarded: 2,
  pointsPossible: 3,
  passed: true,
  review: [
    {
      attemptQuestionId: 'q1',
      prompt: 'Capital of Uzbekistan?',
      yourAnswer: ['Tashkent'],
      correctAnswer: ['Tashkent'],
      isCorrect: true,
      pointsAwarded: 1,
      explanation: 'Tashkent is the capital.',
    },
    {
      attemptQuestionId: 'q2',
      prompt: 'Capital of France?',
      yourAnswer: ['Marseille'],
      correctAnswer: ['Paris'],
      isCorrect: false,
      pointsAwarded: 0,
      explanation: 'Paris is the capital.',
    },
    {
      attemptQuestionId: 'q3',
      prompt: 'Unanswered question?',
      yourAnswer: [],
      correctAnswer: ['Something'],
      isCorrect: false,
      pointsAwarded: 0,
    },
  ],
};

beforeEach(() => {
  jest.clearAllMocks();
  mockUseLocalSearchParams.mockReturnValue({ id: 'attempt-1' });
});

describe('AttemptReviewScreen', () => {
  it('renders the score, pass state and every review item', async () => {
    mockUseAttemptReview.mockReturnValue({
      data: REVIEW_WITH_ANSWERS,
      isLoading: false,
      isError: false,
      error: null,
      refetch: jest.fn(),
    });
    await renderScreen();

    expect(screen.getByTestId('review-score')).toBeTruthy();
    expect(screen.getByTestId('review-passed')).toBeTruthy();
    expect(screen.getAllByTestId('review-item')).toHaveLength(3);
  });

  it('renders explanations when the reveal gate included them', async () => {
    mockUseAttemptReview.mockReturnValue({
      data: REVIEW_WITH_ANSWERS,
      isLoading: false,
      isError: false,
      error: null,
      refetch: jest.fn(),
    });
    await renderScreen();

    expect(screen.getAllByTestId('explanation')).toHaveLength(2);
    expect(screen.getByText('Tashkent is the capital.')).toBeTruthy();
  });

  it('renders an unanswered question with "not answered" instead of a blank line', async () => {
    mockUseAttemptReview.mockReturnValue({
      data: REVIEW_WITH_ANSWERS,
      isLoading: false,
      isError: false,
      error: null,
      refetch: jest.fn(),
    });
    await renderScreen();

    expect(screen.getByText(i18n.t('attemptReview.notAnswered'))).toBeTruthy();
  });

  it('shows the answers-withheld banner when every item omits correctAnswer', async () => {
    const withheld = {
      ...REVIEW_WITH_ANSWERS,
      review: REVIEW_WITH_ANSWERS.review.map((item) => {
        const { correctAnswer, ...rest } = item;
        void correctAnswer;
        return rest;
      }),
    };
    mockUseAttemptReview.mockReturnValue({
      data: withheld,
      isLoading: false,
      isError: false,
      error: null,
      refetch: jest.fn(),
    });
    await renderScreen();

    expect(screen.getByTestId('answers-withheld')).toBeTruthy();
    expect(screen.queryByTestId('correct-answer')).toBeNull();
  });

  it('maps a load error through ErrorState with a retry action', async () => {
    const refetch = jest.fn();
    mockUseAttemptReview.mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: true,
      error: new AttemptsApiError('ATTEMPT_NOT_GRADED', 409),
      refetch,
    });
    await renderScreen();

    expect(screen.getByTestId('review-error')).toBeTruthy();
  });
});
