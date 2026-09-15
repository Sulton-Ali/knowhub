import { render, screen } from '@testing-library/react-native';
import { I18nextProvider } from 'react-i18next';

// `src/config.ts` reads `Constants.expoConfig.extra`, unpopulated under `jest-expo`.
jest.mock('../config', () => ({
  API_URL: 'http://localhost:3000',
  WEB_URL: 'http://localhost:4200',
}));

// `<Stack.Screen>` needs a real navigator ancestor to register options against — mocked
// to a no-op so this screen can render standalone, the same way `expo-router` route
// files are tested elsewhere in this suite (`HomeScreen.test.tsx` imports the route
// directly rather than going through the router).
jest.mock('expo-router', () => ({
  useLocalSearchParams: jest.fn(),
  Stack: { Screen: () => null },
}));

// `useTeacher`/`useContentList` (TanStack Query) mocked so this test exercises
// rendering only, matching `HomeScreen.test.tsx`'s pattern.
jest.mock('../api/public', () => ({
  ...jest.requireActual('../api/public'),
  useTeacher: jest.fn(),
  useContentList: jest.fn(),
}));

import { useLocalSearchParams } from 'expo-router';

import i18n from '../i18n';
import TeacherProfileScreen from '../../app/teachers/[id]';
import { KnowHubApiError, useContentList, useTeacher } from '../api/public';

const mockUseLocalSearchParams = useLocalSearchParams as jest.Mock;
const mockUseTeacher = useTeacher as jest.Mock;
const mockUseContentList = useContentList as jest.Mock;

function baseContentListResult() {
  return {
    data: undefined,
    isLoading: false,
    isError: false,
    error: null,
    isRefetching: false,
    refetch: jest.fn(),
    hasNextPage: false,
    isFetchingNextPage: false,
    fetchNextPage: jest.fn(),
  };
}

describe('TeacherProfileScreen (phase-8/m4 review round 3)', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('uz');
    mockUseLocalSearchParams.mockReset();
    mockUseTeacher.mockReset();
    mockUseContentList.mockReset();
  });

  it('renders ErrorState (not a crash, not a silent empty list) when the id is invalid', async () => {
    // A malformed/typo'd deep link: the profile call happens to resolve (this backend
    // route doesn't itself reject the shape), but `useContentList({ authorId: id })`
    // fails its own `contentListQuerySchema` check — this is exactly the "invalid id
    // never crashes the render, and the screen must show it, not silently show 'no
    // content'" case from the phase-8/m4 review's round-3 finding.
    mockUseLocalSearchParams.mockReturnValue({ id: 'not-a-uuid' });
    mockUseTeacher.mockReturnValue({
      data: {
        id: 'not-a-uuid',
        firstName: 'X',
        lastName: 'Y',
        displayName: 'X Y',
        headline: null,
        avatarMediaId: null,
        followerCount: 0,
      },
      isLoading: false,
      isError: false,
      error: null,
      refetch: jest.fn(),
    });
    mockUseContentList.mockReturnValue({
      ...baseContentListResult(),
      isError: true,
      error: new KnowHubApiError('VALIDATION_FAILED'),
    });

    await render(
      <I18nextProvider i18n={i18n}>
        <TeacherProfileScreen />
      </I18nextProvider>,
    );

    expect(screen.getByTestId('teacher-profile-error')).toBeTruthy();
    expect(screen.queryByTestId('teacher-profile-content')).toBeNull();
  });

  it('renders ErrorState when the profile lookup itself fails for an invalid id', async () => {
    mockUseLocalSearchParams.mockReturnValue({ id: 'not-a-uuid' });
    mockUseTeacher.mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: true,
      error: new KnowHubApiError('NOT_FOUND'),
      refetch: jest.fn(),
    });
    mockUseContentList.mockReturnValue(baseContentListResult());

    await render(
      <I18nextProvider i18n={i18n}>
        <TeacherProfileScreen />
      </I18nextProvider>,
    );

    expect(screen.getByTestId('teacher-profile-error')).toBeTruthy();
  });
});
