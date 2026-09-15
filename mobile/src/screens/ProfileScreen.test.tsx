import en from '@knowhub/i18n/en.json';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { I18nextProvider } from 'react-i18next';

import i18n from '../i18n';
import ProfileScreen from '../../app/(tabs)/profile';
import { signOut, useAuthSession } from '../auth/session';
import { profileErrorCode, useMyBadges, useMyCertificates, useMyProfile } from '../api/profile';

jest.mock('../auth/session', () => ({
  signOut: jest.fn(),
  useAuthSession: jest.fn(),
}));

// `../api/profile.ts` (real, via `jest.requireActual` below for `profileErrorCode`)
// imports `../config`, which reads `Constants.expoConfig.extra` — unpopulated under
// `jest-expo` (same `../api/public.test.ts`/`../api/http.test.ts` precedent).
jest.mock('../config', () => ({
  API_URL: 'http://localhost:3000',
  WEB_URL: 'http://localhost:4200',
}));

// `app/(tabs)/profile.tsx` (Phase 8 M6) also reads `useMyProfile`/`useMyBadges`/
// `useMyCertificates` from `../api/profile` — mocked wholesale here, the same way
// `useAuthSession` already is, so this screen-level test never needs a real
// `QueryClientProvider`/network mock (that belongs to `../api/profile.test.tsx`).
jest.mock('../api/profile', () => ({
  useMyProfile: jest.fn(),
  useMyBadges: jest.fn(),
  useMyCertificates: jest.fn(),
  useActiveLocale: jest.fn().mockReturnValue('en'),
  profileErrorCode: jest.requireActual('../api/profile').profileErrorCode,
}));

const mockedSignOut = signOut as jest.MockedFunction<typeof signOut>;
const mockedUseAuthSession = useAuthSession as jest.MockedFunction<typeof useAuthSession>;
const mockedUseMyProfile = useMyProfile as jest.MockedFunction<typeof useMyProfile>;
const mockedUseMyBadges = useMyBadges as jest.MockedFunction<typeof useMyBadges>;
const mockedUseMyCertificates = useMyCertificates as jest.MockedFunction<typeof useMyCertificates>;

const IDLE_PROFILE: ReturnType<typeof useMyProfile> = {
  roles: ['student'],
  totalPoints: 0,
  rank: null,
  statsLoading: false,
  statsErrorCode: null,
  refetchStats: jest.fn(),
};

function idleInfiniteQuery(): Record<string, unknown> {
  return {
    data: { pages: [{ data: [], meta: { hasMore: false, nextCursor: undefined } }] },
    isLoading: false,
    isError: false,
    error: null,
    hasNextPage: false,
    isFetchingNextPage: false,
    fetchNextPage: jest.fn(),
  };
}

describe('ProfileScreen', () => {
  beforeEach(async () => {
    jest.clearAllMocks();
    await i18n.changeLanguage('en');
    mockedUseMyProfile.mockReturnValue(IDLE_PROFILE);
    mockedUseMyBadges.mockReturnValue(
      idleInfiniteQuery() as unknown as ReturnType<typeof useMyBadges>,
    );
    mockedUseMyCertificates.mockReturnValue(
      idleInfiniteQuery() as unknown as ReturnType<typeof useMyCertificates>,
    );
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

  it('renders the points and rank stat cards from useMyProfile', async () => {
    mockedUseAuthSession.mockReturnValue({
      user: { id: '1', email: 'student@knowhub.local', name: 'Student One', emailVerified: true },
      isPending: false,
    });
    mockedUseMyProfile.mockReturnValue({ ...IDLE_PROFILE, totalPoints: 240, rank: 7 });
    await renderScreen();

    expect(screen.getByTestId('profile-points-total')).toHaveTextContent('240', { exact: false });
    expect(screen.getByTestId('profile-rank')).toHaveTextContent('7', { exact: false });
  });

  it('renders the stats error state (never a silent 0) when /me/stats fails, and retry calls refetchStats', async () => {
    mockedUseAuthSession.mockReturnValue({
      user: { id: '1', email: 'student@knowhub.local', name: 'Student One', emailVerified: true },
      isPending: false,
    });
    const refetchStats = jest.fn();
    mockedUseMyProfile.mockReturnValue({
      ...IDLE_PROFILE,
      totalPoints: null,
      rank: null,
      statsErrorCode: 'INTERNAL_ERROR',
      refetchStats,
    });
    await renderScreen();

    expect(screen.getByTestId('profile-stats-error')).toBeTruthy();
    expect(screen.getByText(en.errors.INTERNAL_ERROR)).toBeTruthy();
    expect(screen.queryByTestId('profile-points-total')).toBeNull();
    expect(screen.queryByTestId('profile-rank')).toBeNull();
    expect(screen.queryByText('0')).toBeNull();

    await fireEvent.press(screen.getByTestId('profile-stats-error-retry'));
    expect(refetchStats).toHaveBeenCalledTimes(1);
  });

  it('renders an earned badge in the badge grid', async () => {
    mockedUseAuthSession.mockReturnValue({
      user: { id: '1', email: 'student@knowhub.local', name: 'Student One', emailVerified: true },
      isPending: false,
    });
    mockedUseMyBadges.mockReturnValue({
      ...idleInfiniteQuery(),
      data: {
        pages: [
          {
            data: [
              {
                id: 'b1',
                slug: 'first-pass',
                kind: 'automatic',
                iconMediaId: null,
                pointsReward: 10,
                locale: 'en',
                translationFallback: false,
                name: 'First pass',
                description: 'Passed your first test.',
                awardedAt: '2026-09-01T00:00:00.000Z',
                reason: null,
              },
            ],
            meta: { hasMore: false, nextCursor: undefined },
          },
        ],
      },
    } as unknown as ReturnType<typeof useMyBadges>);
    await renderScreen();

    expect(screen.getByText('First pass')).toBeTruthy();
    expect(screen.queryByTestId('profile-badges-empty')).toBeNull();
  });

  it('shows the badges empty state when the caller has none', async () => {
    mockedUseAuthSession.mockReturnValue({
      user: { id: '1', email: 'student@knowhub.local', name: 'Student One', emailVerified: true },
      isPending: false,
    });
    await renderScreen();

    expect(screen.getByTestId('profile-badges-empty')).toBeTruthy();
  });

  it('shows the certificates empty state when the caller has none', async () => {
    mockedUseAuthSession.mockReturnValue({
      user: { id: '1', email: 'student@knowhub.local', name: 'Student One', emailVerified: true },
      isPending: false,
    });
    await renderScreen();

    expect(screen.getByTestId('profile-certificates-empty')).toBeTruthy();
  });

  it('profileErrorCode (re-exported) maps a non-KnowHubApiError to INTERNAL_ERROR', () => {
    expect(profileErrorCode(new Error('boom'))).toBe('INTERNAL_ERROR');
  });
});
