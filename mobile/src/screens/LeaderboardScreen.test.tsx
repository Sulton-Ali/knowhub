import { render, screen, within } from '@testing-library/react-native';
import { I18nextProvider } from 'react-i18next';

// `src/config.ts` reads `Constants.expoConfig.extra`, unpopulated under `jest-expo`.
jest.mock('../config', () => ({
  API_URL: 'http://localhost:3000',
  WEB_URL: 'http://localhost:4200',
}));

// `<Stack.Screen>` needs a real navigator ancestor — mocked to a no-op, same
// `TeacherProfileScreen.test.tsx` precedent.
jest.mock('expo-router', () => ({
  Stack: { Screen: () => null },
}));

jest.mock('../api/profile', () => ({
  useLeaderboard: jest.fn(),
  profileErrorCode: jest.requireActual('../api/profile').profileErrorCode,
}));

jest.mock('../auth/session', () => ({
  useAuthSession: jest.fn(),
}));

import i18n from '../i18n';
import LeaderboardScreen from '../../app/leaderboard';
import { useLeaderboard } from '../api/profile';
import { useAuthSession } from '../auth/session';

const mockedUseLeaderboard = useLeaderboard as jest.MockedFunction<typeof useLeaderboard>;
const mockedUseAuthSession = useAuthSession as jest.MockedFunction<typeof useAuthSession>;

async function renderScreen() {
  await render(
    <I18nextProvider i18n={i18n}>
      <LeaderboardScreen />
    </I18nextProvider>,
  );
}

describe('LeaderboardScreen', () => {
  beforeEach(async () => {
    jest.clearAllMocks();
    await i18n.changeLanguage('en');
  });

  it("highlights the signed-in caller's own row and shows the 'You' badge only on it", async () => {
    mockedUseAuthSession.mockReturnValue({
      user: { id: 'user-2', email: 'a@b.com', name: 'A', emailVerified: true },
      isPending: false,
    });
    mockedUseLeaderboard.mockReturnValue({
      data: {
        pages: [
          {
            data: [
              {
                userId: 'user-1',
                displayName: 'Top Student',
                rank: 1,
                points: 500,
                computedAt: '2026-09-01T00:00:00.000Z',
              },
              {
                userId: 'user-2',
                displayName: 'Me',
                rank: 2,
                points: 300,
                computedAt: '2026-09-01T00:00:00.000Z',
              },
            ],
            meta: { hasMore: false, nextCursor: undefined },
          },
        ],
      },
      isLoading: false,
      isError: false,
      error: null,
      isRefetching: false,
      hasNextPage: false,
      isFetchingNextPage: false,
      fetchNextPage: jest.fn(),
      refetch: jest.fn(),
    } as unknown as ReturnType<typeof useLeaderboard>);

    await renderScreen();

    const rows = screen.getAllByTestId('leaderboard-row');
    expect(rows).toHaveLength(2);
    // Review MINOR 6: assert the "You" badge is INSIDE the row whose displayName is the
    // current user's ("Me"), and absent from the OTHER row ("Top Student") — a plain
    // "exactly one badge renders somewhere" count does not catch `===` mutated to `!==`
    // (with two rows, that mutation still yields exactly one badge, just on the wrong row).
    const meRow = rows.find((row) => within(row).queryByText('Me') !== null);
    const otherRow = rows.find((row) => within(row).queryByText('Top Student') !== null);
    expect(meRow).toBeDefined();
    expect(otherRow).toBeDefined();
    expect(within(meRow!).getByTestId('leaderboard-you-badge')).toBeTruthy();
    expect(within(otherRow!).queryByTestId('leaderboard-you-badge')).toBeNull();
  });
});
