import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { I18nextProvider } from 'react-i18next';
import { Alert } from 'react-native';

// See `test-intro-screen.test.tsx`'s identical comment.
jest.mock('../config', () => ({
  API_URL: 'http://localhost:3000',
  WEB_URL: 'http://localhost:4200',
}));

import i18n from '../i18n';
import TakeAttemptScreen from '../../app/attempts/[id]';
import { AttemptsApiError } from '../api/attempts';

const mockPush = jest.fn();
const mockReplace = jest.fn();
const mockUseLocalSearchParams = jest.fn();

jest.mock('expo-router', () => ({
  router: {
    push: (...args: unknown[]) => mockPush(...args),
    replace: (...args: unknown[]) => mockReplace(...args),
  },
  useLocalSearchParams: () => mockUseLocalSearchParams(),
  Stack: { Screen: () => null },
}));

const mockUseAttempt = jest.fn();
const mockUseSubmitAttempt = jest.fn();
let capturedOnTerminalFailure: ((code: string) => void) | undefined;
const mockEnqueue = jest.fn();
const mockSettle = jest.fn().mockResolvedValue(undefined);
const mockHasUnsaved = jest.fn().mockReturnValue(false);

jest.mock('../api/attempts', () => ({
  ...jest.requireActual('../api/attempts'),
  useAttempt: (...args: unknown[]) => mockUseAttempt(...args),
  useSubmitAttempt: (...args: unknown[]) => mockUseSubmitAttempt(...args),
  useSaveAnswer: (_attemptId: string, onTerminalFailure?: (code: string) => void) => {
    capturedOnTerminalFailure = onTerminalFailure;
    return {
      states: {},
      overallState: 'idle',
      failureCode: null,
      stateOf: () => 'idle',
      enqueue: mockEnqueue,
      retryNow: jest.fn(),
      settle: mockSettle,
      hasUnsaved: mockHasUnsaved,
    };
  },
}));

const OPT_A = '0192b2e0-0000-7000-8000-0000000000d1';
const OPT_B = '0192b2e0-0000-7000-8000-0000000000d2';
const OPT_C = '0192b2e0-0000-7000-8000-0000000000d3';

const NOW = '2026-08-04T10:05:00.000Z';

function baseData(deadlineAt: string | null = '2026-08-04T10:30:00.000Z') {
  return {
    attemptId: 'attempt-1',
    testId: 'test-1',
    attemptNo: 1,
    startedAt: '2026-08-04T10:00:00.000Z',
    deadlineAt,
    serverTime: NOW,
    pointsPossible: 3,
    questions: [
      {
        attemptQuestionId: 'question-single',
        type: 'single_choice',
        sortOrder: 1,
        pointsPossible: 1,
        prompt: 'Capital of Uzbekistan?',
        translationFallback: false,
        options: [
          { id: OPT_A, text: 'Tashkent' },
          { id: OPT_B, text: 'Samarkand' },
        ],
      },
      {
        attemptQuestionId: 'question-multi',
        type: 'multi_choice',
        sortOrder: 2,
        pointsPossible: 1,
        prompt: 'Which are cities?',
        translationFallback: false,
        options: [
          { id: OPT_B, text: 'Samarkand' },
          { id: OPT_C, text: 'Bukhara' },
        ],
      },
      {
        attemptQuestionId: 'question-short',
        type: 'short_answer',
        sortOrder: 3,
        pointsPossible: 1,
        prompt: 'Name a river in Uzbekistan.',
        translationFallback: false,
      },
    ],
    answers: [],
  };
}

// `render` is async in this version of @testing-library/react-native — every call site
// below awaits it (same pattern `src/screens/TeacherProfileScreen.test.tsx` uses).
function renderScreen() {
  return render(
    <I18nextProvider i18n={i18n}>
      <TakeAttemptScreen />
    </I18nextProvider>,
  );
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.useRealTimers();
  mockUseLocalSearchParams.mockReturnValue({ id: 'attempt-1' });
  mockUseAttempt.mockReturnValue({
    data: baseData(),
    isLoading: false,
    isError: false,
    error: null,
    refetch: jest.fn(),
  });
  mockUseSubmitAttempt.mockReturnValue({ isPending: false, mutateAsync: jest.fn() });
});

describe('TakeAttemptScreen', () => {
  it('renders the first question as single_choice options', async () => {
    await renderScreen();
    expect(screen.getByTestId('answer-single-choice')).toBeTruthy();
    expect(screen.getByText('Capital of Uzbekistan?')).toBeTruthy();
  });

  it('Next paginates to the multi_choice question', async () => {
    await renderScreen();
    await fireEvent.press(screen.getByTestId('attempt-next'));
    expect(screen.getByTestId('answer-multi-choice')).toBeTruthy();
    expect(screen.getByText('Which are cities?')).toBeTruthy();
  });

  it('paginates through to the short_answer question', async () => {
    await renderScreen();
    await fireEvent.press(screen.getByTestId('attempt-next'));
    await fireEvent.press(screen.getByTestId('attempt-next'));
    expect(screen.getByTestId('answer-short-answer')).toBeTruthy();
  });

  it('selecting a single_choice option enqueues the exact PUT payload shape', async () => {
    await renderScreen();
    await fireEvent.press(screen.getByTestId(`answer-option-${OPT_A}`));

    expect(mockEnqueue).toHaveBeenCalledWith('question-single', {
      selectedOptionIds: [OPT_A],
      textAnswer: null,
    });
  });

  it('marks a question chip answered once it has a selection', async () => {
    await renderScreen();
    expect(screen.getByTestId('question-chip-0').props.accessibilityLabel).toBe(
      i18n.t('attempt.legend.unanswered'),
    );

    await fireEvent.press(screen.getByTestId(`answer-option-${OPT_A}`));

    expect(screen.getByTestId('question-chip-0').props.accessibilityLabel).toBe(
      i18n.t('attempt.legend.answered'),
    );
  });

  it('toggling multi_choice options enqueues an accumulating selectedOptionIds', async () => {
    await renderScreen();
    await fireEvent.press(screen.getByTestId('attempt-next'));

    await fireEvent.press(screen.getByTestId(`answer-option-${OPT_B}`));
    expect(mockEnqueue).toHaveBeenLastCalledWith('question-multi', {
      selectedOptionIds: [OPT_B],
      textAnswer: null,
    });

    await fireEvent.press(screen.getByTestId(`answer-option-${OPT_C}`));
    expect(mockEnqueue).toHaveBeenLastCalledWith('question-multi', {
      selectedOptionIds: [OPT_B, OPT_C],
      textAnswer: null,
    });
  });

  it('debounces a short_answer draft before enqueueing it', async () => {
    // Real timers throughout, on purpose: `render`/`fireEvent` are real-time async under
    // this testing-library version (see `renderScreen`'s comment), and mixing them with
    // `jest.useFakeTimers()` around a component that also owns a real `setInterval`
    // (the countdown ticker) left a handle open past the end of the test. The debounce
    // window itself (800ms) is already pinned exactly by `debounced-autosave.test.ts`
    // with fake timers and no React tree involved — this test only proves the WIRING:
    // that typing eventually reaches `AnswerSaveQueue.enqueue` with the right shape.
    await renderScreen();
    await fireEvent.press(screen.getByTestId('attempt-next'));
    await fireEvent.press(screen.getByTestId('attempt-next'));

    await fireEvent.changeText(screen.getByTestId('answer-text-input'), 'Amu Darya');
    expect(mockEnqueue).not.toHaveBeenCalled();

    await waitFor(
      () =>
        expect(mockEnqueue).toHaveBeenCalledWith('question-short', {
          selectedOptionIds: [],
          textAnswer: 'Amu Darya',
        }),
      { timeout: 2_000 },
    );
  });

  it('shows the countdown as danger under one minute remaining', async () => {
    const deadline = new Date(Date.parse(NOW) + 30_000).toISOString();
    mockUseAttempt.mockReturnValue({
      data: baseData(deadline),
      isLoading: false,
      isError: false,
      error: null,
      refetch: jest.fn(),
    });
    await renderScreen();
    expect(screen.getByTestId('countdown').props.accessibilityLabel).toBe('danger');
  });

  it('shows the countdown as normal with plenty of time left', async () => {
    await renderScreen();
    expect(screen.getByTestId('countdown').props.accessibilityLabel).toBe('normal');
  });

  it('reaching a terminal ATTEMPT_DEADLINE_PASSED from the save queue shows the closed state', async () => {
    await renderScreen();
    expect(screen.queryByTestId('attempt-closed')).toBeNull();

    await act(async () => {
      capturedOnTerminalFailure?.('ATTEMPT_DEADLINE_PASSED');
    });

    await waitFor(() => expect(screen.getByTestId('attempt-closed')).toBeTruthy());
    await fireEvent.press(screen.getByTestId('attempt-closed-view-result'));
    expect(mockReplace).toHaveBeenCalledWith({
      pathname: '/attempts/[id]/review',
      params: { id: 'attempt-1' },
    });
  });

  it('submit confirms, then on a successful submit replaces to the review screen', async () => {
    jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, buttons) => {
      const confirm = buttons?.find((button) => button.text === i18n.t('common.yes'));
      confirm?.onPress?.();
    });
    const mutateAsync = jest.fn().mockResolvedValue({ status: 'submitted' });
    mockUseSubmitAttempt.mockReturnValue({ isPending: false, mutateAsync });
    await renderScreen();

    await fireEvent.press(screen.getByTestId('attempt-submit'));

    await waitFor(() =>
      expect(mockReplace).toHaveBeenCalledWith({
        pathname: '/attempts/[id]/review',
        params: { id: 'attempt-1' },
      }),
    );
    expect(mutateAsync).toHaveBeenCalledTimes(1);
  });

  it('a 410 on submit shows the closed state instead of the review screen', async () => {
    jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, buttons) => {
      const confirm = buttons?.find((button) => button.text === i18n.t('common.yes'));
      confirm?.onPress?.();
    });
    const mutateAsync = jest
      .fn()
      .mockRejectedValue(new AttemptsApiError('ATTEMPT_DEADLINE_PASSED', 410));
    mockUseSubmitAttempt.mockReturnValue({ isPending: false, mutateAsync });
    await renderScreen();

    await fireEvent.press(screen.getByTestId('attempt-submit'));

    await waitFor(() => expect(screen.getByTestId('attempt-closed')).toBeTruthy());
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it('blocks submit and shows a banner when an answer has not reached the server', async () => {
    jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, buttons) => {
      const confirm = buttons?.find((button) => button.text === i18n.t('common.yes'));
      confirm?.onPress?.();
    });
    mockHasUnsaved.mockReturnValueOnce(true);
    const mutateAsync = jest.fn();
    mockUseSubmitAttempt.mockReturnValue({ isPending: false, mutateAsync });
    await renderScreen();

    await fireEvent.press(screen.getByTestId('attempt-submit'));

    await waitFor(() => expect(screen.getByTestId('unsaved-blocked')).toBeTruthy());
    expect(mutateAsync).not.toHaveBeenCalled();
  });
});
