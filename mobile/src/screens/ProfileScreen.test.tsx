import en from '@knowhub/i18n/en.json';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { I18nextProvider } from 'react-i18next';

import i18n from '../i18n';
import ProfileScreen from '../../app/(tabs)/profile';
import { signOut, useAuthSession } from '../auth/session';

jest.mock('../auth/session', () => ({
  signOut: jest.fn(),
  useAuthSession: jest.fn(),
}));

const mockedSignOut = signOut as jest.MockedFunction<typeof signOut>;
const mockedUseAuthSession = useAuthSession as jest.MockedFunction<typeof useAuthSession>;

describe('ProfileScreen', () => {
  beforeEach(async () => {
    jest.clearAllMocks();
    await i18n.changeLanguage('en');
  });

  async function renderScreen() {
    await render(
      <I18nextProvider i18n={i18n}>
        <ProfileScreen />
      </I18nextProvider>,
    );
  }

  it('shows sign-in / sign-up links when signed out', async () => {
    mockedUseAuthSession.mockReturnValue({ user: null, isPending: false });
    await renderScreen();

    expect(screen.getByTestId('profile-sign-in-link')).toBeTruthy();
    expect(screen.getByTestId('profile-sign-up-link')).toBeTruthy();
  });

  it('shows the signed-in user and a sign-out button', async () => {
    mockedUseAuthSession.mockReturnValue({
      user: { id: '1', email: 'student@knowhub.local', name: 'Student One', emailVerified: true },
      isPending: false,
    });
    await renderScreen();

    expect(screen.getByText('Student One')).toBeTruthy();
    expect(screen.getByTestId('profile-sign-out')).toBeTruthy();
    expect(screen.queryByTestId('profile-verify-email-notice')).toBeNull();
  });

  it('shows the verify-email notice for an unverified signed-in user', async () => {
    mockedUseAuthSession.mockReturnValue({
      user: {
        id: '1',
        email: 'student@knowhub.local',
        name: 'Student One',
        emailVerified: false,
      },
      isPending: false,
    });
    await renderScreen();

    expect(screen.getByTestId('profile-verify-email-notice')).toBeTruthy();
  });

  it('shows a mapped error when sign-out fails, credential still considered dropped', async () => {
    mockedUseAuthSession.mockReturnValue({
      user: { id: '1', email: 'student@knowhub.local', name: 'Student One', emailVerified: true },
      isPending: false,
    });
    mockedSignOut.mockRejectedValue({ code: 'INTERNAL_ERROR' });
    await renderScreen();

    await fireEvent.press(screen.getByTestId('profile-sign-out'));

    await waitFor(() => {
      expect(screen.getByTestId('profile-sign-out-error')).toBeTruthy();
    });
    expect(screen.getByText(en.authErrors.INTERNAL_ERROR)).toBeTruthy();
    expect(mockedSignOut).toHaveBeenCalledTimes(1);
  });
});
