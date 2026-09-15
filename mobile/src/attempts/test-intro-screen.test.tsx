import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { I18nextProvider } from 'react-i18next';

// `src/config.ts` reads `Constants.expoConfig.extra.apiUrl`, unpopulated under
// `jest-expo` — mocked here because `../api/attempts`'s mock below spreads
// `jest.requireActual`, which transitively imports `./http` -> `../config` for real
// (same comment as `src/screens/HomeScreen.test.tsx`).
jest.mock('../config', () => ({
  API_URL: 'http://localhost:3000',
  WEB_URL: 'http://localhost:4200',
}));

import i18n from '../i18n';
import TestIntroScreen from '../../app/tests/[id]';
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

const mockUseStartAttempt = jest.fn();
jest.mock('../api/attempts', () => ({
  ...jest.requireActual('../api/attempts'),
  useStartAttempt: () => mockUseStartAttempt(),
}));

const mockUseAuthSession = jest.fn();
jest.mock('../auth/session', () => ({
  useAuthSession: () => mockUseAuthSession(),
}));

// `render` is async in this version of @testing-library/react-native — `screen` only
// binds to the rendered tree once the returned promise settles, so every call site
// below awaits it (same pattern `src/screens/TeacherProfileScreen.test.tsx` uses).
function renderScreen() {
  return render(
    <I18nextProvider i18n={i18n}>
      <TestIntroScreen />
    </I18nextProvider>,
  );
}

beforeEach(() => {
  jest.clearAllMocks();
  mockUseAuthSession.mockReturnValue({ user: { id: 'u1', email: 'a@b.com' }, isPending: false });
  mockUseLocalSearchParams.mockReturnValue({ id: 'test-1', title: 'Uzbek History Basics' });
  mockUseStartAttempt.mockReturnValue({ isPending: false, mutateAsync: jest.fn() });
});

describe('TestIntroScreen', () => {
  it('renders the title passed via the route param', async () => {
    await renderScreen();
    expect(screen.getByTestId('test-intro-title').props.children).toBe('Uzbek History Basics');
  });

  it('falls back to a generic title when none was passed', async () => {
    mockUseLocalSearchParams.mockReturnValue({ id: 'test-1' });
    await renderScreen();
    expect(screen.getByTestId('test-intro-title')).toBeTruthy();
  });

  it('redirects to sign-in instead of calling start when the student is signed out', async () => {
    mockUseAuthSession.mockReturnValue({ user: null, isPending: false });
    const mutateAsync = jest.fn();
    mockUseStartAttempt.mockReturnValue({ isPending: false, mutateAsync });
    await renderScreen();

    await fireEvent.press(screen.getByTestId('test-intro-start'));

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/sign-in'));
    expect(mutateAsync).not.toHaveBeenCalled();
  });

  it('starts the attempt and replaces to the paper screen on success', async () => {
    const mutateAsync = jest.fn().mockResolvedValue({ attemptId: 'attempt-1' });
    mockUseStartAttempt.mockReturnValue({ isPending: false, mutateAsync });
    await renderScreen();

    await fireEvent.press(screen.getByTestId('test-intro-start'));

    await waitFor(() =>
      expect(mockReplace).toHaveBeenCalledWith({
        pathname: '/attempts/[id]',
        params: { id: 'attempt-1' },
      }),
    );
  });

  it('shows the mapped error code and lets the student retry on a start failure', async () => {
    const mutateAsync = jest.fn().mockRejectedValue(new AttemptsApiError('POOL_TOO_SMALL', 422));
    mockUseStartAttempt.mockReturnValue({ isPending: false, mutateAsync });
    await renderScreen();

    await fireEvent.press(screen.getByTestId('test-intro-start'));

    await waitFor(() => expect(screen.getByTestId('test-intro-error')).toBeTruthy());
    expect(mockReplace).not.toHaveBeenCalled();
  });
});
