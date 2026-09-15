import en from '@knowhub/i18n/en.json';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { I18nextProvider } from 'react-i18next';

import i18n from '../i18n';
import SignInScreen from '../../app/(auth)/sign-in';
import { signInEmail } from '../auth/session';

jest.mock('../auth/session', () => ({
  signInEmail: jest.fn(),
}));

const mockBack = jest.fn();
jest.mock('expo-router', () => {
  // jest.mock factories cannot reference out-of-scope imports; requiring react-native
  // here is the sanctioned way.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { Text } = require('react-native');
  return {
    router: { back: (...args: unknown[]) => mockBack(...(args as [])) },
    // Minimal stand-in: SignInScreen only ever renders `Link` with text children.
    Link: ({ children }: { children: React.ReactNode }) => <Text>{children}</Text>,
  };
});

const mockedSignInEmail = signInEmail as jest.MockedFunction<typeof signInEmail>;

describe('SignInScreen', () => {
  beforeEach(async () => {
    jest.clearAllMocks();
    await i18n.changeLanguage('en');
  });

  async function renderScreen() {
    await render(
      <I18nextProvider i18n={i18n}>
        <SignInScreen />
      </I18nextProvider>,
    );
  }

  it('submits email and password and navigates back on success', async () => {
    mockedSignInEmail.mockResolvedValue(undefined);
    await renderScreen();

    await fireEvent.changeText(screen.getByTestId('sign-in-email'), 'student@knowhub.local');
    await fireEvent.changeText(screen.getByTestId('sign-in-password'), 'Knowhub-Test-2026!');
    await fireEvent.press(screen.getByTestId('sign-in-submit'));

    await waitFor(() => {
      expect(mockedSignInEmail).toHaveBeenCalledWith({
        email: 'student@knowhub.local',
        password: 'Knowhub-Test-2026!',
      });
    });
    await waitFor(() => {
      expect(mockBack).toHaveBeenCalledTimes(1);
    });
  });

  it('shows the mapped error message on a failed sign-in', async () => {
    mockedSignInEmail.mockRejectedValue({ code: 'INVALID_EMAIL_OR_PASSWORD' });
    await renderScreen();

    await fireEvent.changeText(screen.getByTestId('sign-in-email'), 'student@knowhub.local');
    await fireEvent.changeText(screen.getByTestId('sign-in-password'), 'wrong-password');
    await fireEvent.press(screen.getByTestId('sign-in-submit'));

    await waitFor(() => {
      expect(screen.getByTestId('sign-in-error')).toBeTruthy();
    });
    expect(screen.getByText(en.authErrors.INVALID_EMAIL_OR_PASSWORD)).toBeTruthy();
    expect(mockBack).not.toHaveBeenCalled();
  });
});
