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
const mockRetryNow = jest.fn();
/** Controllable per test (MINOR 8 — the retry-save button only shows for 'failed'/
 * 'retrying'); reset to 'idle' in `beforeEach`. */
let mockSaveQueueOverallState: 'idle' | 'saving' | 'retrying' | 'saved' | 'failed' = 'idle';

jest.mock('../api/attempts', () => ({
  ...jest.requireActual('../api/attempts'),
  useAttempt: (...args: unknown[]) => mockUseAttempt(...args),
  useSubmitAttempt: (...args: unknown[]) => mockUseSubmitAttempt(...args),
  useSaveAnswer: (_attemptId: string, onTerminalFailure?: (code: string) => void) => {
    capturedOnTerminalFailure = onTerminalFailure;
    return {
      states: {},
      overallState: mockSaveQueueOverallState,
      failureCode: null,
      stateOf: () => 'idle',
      enqueue: mockEnqueue,
      retryNow: mockRetryNow,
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
  mockSaveQueueOverallState = 'idle';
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

/** Auto-confirms the `attempt.submitConfirmTitle` `Alert.alert`, same as every submit
 * test below does inline — factored out once the fix round added a few more. */
function autoConfirmSubmitAlert(): void {
  jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, buttons) => {
    const confirm = buttons?.find((button) => button.text === i18n.t('common.yes'));
    confirm?.onPress?.();
  });
}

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
    autoConfirmSubmitAlert();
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
    autoConfirmSubmitAlert();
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
    autoConfirmSubmitAlert();
    mockHasUnsaved.mockReturnValueOnce(true);
    const mutateAsync = jest.fn();
    mockUseSubmitAttempt.mockReturnValue({ isPending: false, mutateAsync });
    await renderScreen();

    await fireEvent.press(screen.getByTestId('attempt-submit'));

    await waitFor(() => expect(screen.getByTestId('unsaved-blocked')).toBeTruthy());
    expect(mutateAsync).not.toHaveBeenCalled();
  });

  // --- Fix round (Opus/Sonnet review of 48fcba2) ---

  it('at/past the deadline: shows "time is up" but the paper stays fully usable — hard rule 4', async () => {
    // The deadline is already behind `serverTime` at load, so `remainingMs` clamps to
    // zero on the FIRST render — no timer to advance, no open-handle risk (see
    // `debounces a short_answer draft…`'s comment on why fake timers are avoided here).
    const pastDeadline = new Date(Date.parse(NOW) - 1_000).toISOString();
    mockUseAttempt.mockReturnValue({
      data: baseData(pastDeadline),
      isLoading: false,
      isError: false,
      error: null,
      refetch: jest.fn(),
    });
    autoConfirmSubmitAlert();
    const mutateAsync = jest.fn().mockResolvedValue({ status: 'submitted' });
    mockUseSubmitAttempt.mockReturnValue({ isPending: false, mutateAsync });
    await renderScreen();

    // "Time is up" shown…
    expect(screen.getByTestId('time-up')).toBeTruthy();
    // …but the paper is still the paper, not the closed state — AGENTS.md hard rule 4:
    // only the server's 410 closes it, never the countdown.
    expect(screen.queryByTestId('attempt-closed')).toBeNull();
    expect(screen.getByTestId('answer-single-choice')).toBeTruthy();

    // Inputs still enqueue…
    await fireEvent.press(screen.getByTestId(`answer-option-${OPT_A}`));
    expect(mockEnqueue).toHaveBeenCalledWith('question-single', {
      selectedOptionIds: [OPT_A],
      textAnswer: null,
    });

    // …and Submit still reaches the server (only its `410` response would close the
    // paper — the countdown reaching zero must never do that itself).
    await fireEvent.press(screen.getByTestId('attempt-submit'));
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(1));
  });

  it('flushes a pending short_answer draft to the server before the submit POST fires', async () => {
    autoConfirmSubmitAlert();
    let enqueueCallArgsWhenSubmitFired: unknown;
    const mutateAsync = jest.fn().mockImplementation(async () => {
      // Captured INSIDE the mutation's own mock, so this runs at the exact moment the
      // submit POST would fire — proving the flush already landed by then, not just
      // that it eventually happens.
      enqueueCallArgsWhenSubmitFired = mockEnqueue.mock.calls.at(-1);
      return { status: 'submitted' };
    });
    mockUseSubmitAttempt.mockReturnValue({ isPending: false, mutateAsync });
    await renderScreen();
    await fireEvent.press(screen.getByTestId('attempt-next'));
    await fireEvent.press(screen.getByTestId('attempt-next'));

    // Typed, then Submit pressed immediately — well inside the 800ms debounce window,
    // so nothing but `doSubmit`'s own pre-submit flush can have queued this draft.
    await fireEvent.changeText(screen.getByTestId('answer-text-input'), 'Volga');
    await fireEvent.press(screen.getByTestId('attempt-submit'));

    await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(1));
    expect(enqueueCallArgsWhenSubmitFired).toEqual([
      'question-short',
      { selectedOptionIds: [], textAnswer: 'Volga' },
    ]);
  });

  it('never renders the graded submit response on the paper — no answer key lands here', async () => {
    autoConfirmSubmitAlert();
    const mutateAsync = jest.fn().mockResolvedValue({
      status: 'submitted',
      scorePercent: 100,
      pointsAwarded: 3,
      pointsPossible: 3,
      passed: true,
      pointsEarned: 10,
      review: [
        {
          attemptQuestionId: 'question-single',
          prompt: 'Capital of Uzbekistan?',
          yourAnswer: [OPT_A],
          correctAnswer: [OPT_A],
          isCorrect: true,
          pointsAwarded: 1,
          explanation: 'Tashkent is the capital of Uzbekistan.',
        },
      ],
    });
    mockUseSubmitAttempt.mockReturnValue({ isPending: false, mutateAsync });
    await renderScreen();

    await fireEvent.press(screen.getByTestId('attempt-submit'));

    await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(1));
    // `router.replace` is mocked (no real navigation), so the screen stays mounted with
    // whatever it kept from the graded body — which must be nothing.
    expect(screen.queryByText('Tashkent is the capital of Uzbekistan.')).toBeNull();
    expect(screen.queryByTestId('correct-answer')).toBeNull();
    expect(screen.queryByTestId('explanation')).toBeNull();
  });

  it('prefills a selected option from the resume response', async () => {
    mockUseAttempt.mockReturnValue({
      data: {
        ...baseData(),
        answers: [
          { attemptQuestionId: 'question-single', selectedOptionIds: [OPT_B], textAnswer: null },
        ],
      },
      isLoading: false,
      isError: false,
      error: null,
      refetch: jest.fn(),
    });
    await renderScreen();

    expect(screen.getByTestId(`answer-option-${OPT_B}`).props.accessibilityState).toEqual({
      selected: true,
    });
    expect(screen.getByTestId('question-chip-0').props.accessibilityLabel).toBe(
      i18n.t('attempt.legend.answered'),
    );
  });

  it('prefills a short_answer textAnswer from the resume response', async () => {
    mockUseAttempt.mockReturnValue({
      data: {
        ...baseData(),
        answers: [
          { attemptQuestionId: 'question-short', selectedOptionIds: [], textAnswer: 'Zarafshon' },
        ],
      },
      isLoading: false,
      isError: false,
      error: null,
      refetch: jest.fn(),
    });
    await renderScreen();
    await fireEvent.press(screen.getByTestId('attempt-next'));
    await fireEvent.press(screen.getByTestId('attempt-next'));

    expect(screen.getByTestId('answer-text-input').props.value).toBe('Zarafshon');
  });

  it('a second confirmed submit tap while the first is still in flight does not submit twice', async () => {
    autoConfirmSubmitAlert();
    const mutateAsync = jest.fn().mockResolvedValue({ status: 'submitted' });
    mockUseSubmitAttempt.mockReturnValue({ isPending: false, mutateAsync });
    await renderScreen();
    const submitButton = screen.getByTestId('attempt-submit');

    // Calling the raw handler directly (`submitButton.props.onPress()`) was tried and
    // does not work with this `@testing-library/react-native` version: `getByTestId`
    // resolves to the HOST node (a bare `View`), and `onPress` is never forwarded onto
    // it as a prop — `Pressable` consumes it internally and exposes only low-level
    // responder props (`onResponderGrant`/`onClick`/…) on the host, confirmed by
    // logging `Object.keys(submitButton.props)`. `fireEvent.press` reaches the real
    // handler by walking the FIBER tree internally (`findEventHandlerFromFiber` in this
    // library's `fire-event.js`), which is not part of the public API. Awaiting each
    // `fireEvent.press` in sequence doesn't reproduce the race either — it was tried
    // too, and the second press legitimately re-submits, because the first press's
    // `await` only returns once `doSubmit` has fully finished, ref reset included, so
    // there is nothing left to guard against by then.
    //
    // So: both fired inside one `act` scope, unawaited between them, which is the one
    // way that does reproduce two rapid taps landing before either has resolved.
    // `fireEvent.press` opens its own nested `act()` per call, so React logs a harmless
    // "overlapping act()" console.error here — suppressed for this test only, since it
    // is a known limitation of dispatching two concurrent presses through this API, not
    // a real problem; the calls themselves still land synchronously, which is what this
    // test needs. `doSubmit`'s re-entrancy guard is a plain ref set synchronously as its
    // first statement (`submitMutation.isPending`, which only flips once the mutation's
    // own fetch starts, would still read `false` for both at this point and let it
    // through twice).
    const consoleError = jest.spyOn(console, 'error').mockImplementation((message, ...rest) => {
      if (typeof message === 'string' && message.includes('overlapping act() calls')) {
        return;
      }
      console.warn(message, ...rest);
    });
    try {
      await act(async () => {
        fireEvent.press(submitButton);
        fireEvent.press(submitButton);
      });
    } finally {
      consoleError.mockRestore();
    }

    await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(1));
    expect(mockReplace).toHaveBeenCalledTimes(1);
  });

  it('releases the re-entrancy guard after a failed submit, so a retry actually submits again', async () => {
    autoConfirmSubmitAlert();
    const mutateAsync = jest
      .fn()
      .mockRejectedValueOnce(new AttemptsApiError('INTERNAL_ERROR', 0))
      .mockResolvedValueOnce({ status: 'submitted' });
    mockUseSubmitAttempt.mockReturnValue({ isPending: false, mutateAsync });
    await renderScreen();

    await fireEvent.press(screen.getByTestId('attempt-submit'));
    await waitFor(() => expect(screen.getByTestId('submit-error')).toBeTruthy());
    expect(mutateAsync).toHaveBeenCalledTimes(1);

    // The FIRST submit failed and fully unwound (its `finally` ran) — this second,
    // separate tap must reach the server again, not be silently swallowed by a guard
    // that never released.
    await fireEvent.press(screen.getByTestId('attempt-submit'));
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(2));
    expect(mockReplace).toHaveBeenCalledTimes(1);
  });

  it('shows a retry-save button once autosave has failed, and it calls retryNow', async () => {
    mockSaveQueueOverallState = 'failed';
    await renderScreen();

    expect(screen.getByTestId('retry-save')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('retry-save'));
    expect(mockRetryNow).toHaveBeenCalledTimes(1);
  });

  it('shows a retry-save button while autosave is retrying too', async () => {
    mockSaveQueueOverallState = 'retrying';
    await renderScreen();

    expect(screen.getByTestId('retry-save')).toBeTruthy();
  });

  it('shows no retry-save button once autosave is saved', async () => {
    mockSaveQueueOverallState = 'saved';
    await renderScreen();

    expect(screen.queryByTestId('retry-save')).toBeNull();
  });

  it('a 401 on submit marks the session expired, redirects to sign-in, and disables Submit', async () => {
    autoConfirmSubmitAlert();
    const mutateAsync = jest.fn().mockRejectedValue(new AttemptsApiError('UNAUTHENTICATED', 401));
    mockUseSubmitAttempt.mockReturnValue({ isPending: false, mutateAsync });
    await renderScreen();

    await fireEvent.press(screen.getByTestId('attempt-submit'));

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/sign-in'));
    expect(screen.getByTestId('attempt-submit').props.accessibilityState.disabled).toBe(true);
  });
});
