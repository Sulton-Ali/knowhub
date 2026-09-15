import type { ContentListItem } from '@knowhub/contracts';
import { render, screen } from '@testing-library/react-native';
import { I18nextProvider } from 'react-i18next';

import i18n from '../i18n';
import HomeScreen from '../../app/(tabs)/index';
import { useContentList } from '../api/public';

// `src/config.ts` reads `Constants.expoConfig.extra.apiUrl`, which `jest-expo`'s
// `expo-constants` mock does not populate (see `src/api/public.test.ts`'s identical
// comment) — `../api/public` (imported for real below, via `requireActual`, for its
// non-hook exports) transitively imports it, so it needs the same mock here.
jest.mock('../config', () => ({ API_URL: 'http://localhost:3000' }));

// The Home tab is the public content feed (Phase 8 M4) — `useContentList` (TanStack
// Query) is mocked so this test exercises rendering only, with no real network or
// QueryClientProvider needed.
jest.mock('../api/public', () => ({
  ...jest.requireActual('../api/public'),
  useContentList: jest.fn(),
}));

const mockUseContentList = useContentList as jest.Mock;

function baseQueryResult(overrides: Partial<ReturnType<typeof useContentList>> = {}) {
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
    ...overrides,
  };
}

function itemFixture(overrides: Partial<ContentListItem> = {}): ContentListItem {
  return {
    id: '0192b2e0-0000-0000-0000-000000000001',
    type: 'post',
    categoryId: '0192b2e0-0000-0000-0000-000000000099',
    authorId: '0192b2e0-0000-0000-0000-000000000002',
    coverMediaId: null,
    accessLevel: 'public',
    originalLocale: 'uz',
    locale: 'uz',
    translationFallback: false,
    title: 'Salom, dunyo!',
    slug: 'salom-dunyo',
    summary: 'A short summary.',
    readingTimeMinutes: 3,
    viewCount: 10,
    publishedAt: '2026-09-01T10:00:00Z',
    ...overrides,
  };
}

describe('HomeScreen (content feed)', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('uz');
    mockUseContentList.mockReset();
  });

  it('renders a card per content item', async () => {
    mockUseContentList.mockReturnValue(
      baseQueryResult({
        data: {
          pages: [
            {
              data: [itemFixture(), itemFixture({ id: '2', slug: 'ikkinchi', title: 'Ikkinchi' })],
              meta: { hasMore: false },
            },
          ],
          pageParams: [undefined],
        },
      }),
    );

    await render(
      <I18nextProvider i18n={i18n}>
        <HomeScreen />
      </I18nextProvider>,
    );

    expect(screen.getByTestId('content-list')).toBeTruthy();
    expect(screen.getByText('Salom, dunyo!')).toBeTruthy();
    expect(screen.getByText('Ikkinchi')).toBeTruthy();
  });

  it('shows the empty state when the feed has no items', async () => {
    mockUseContentList.mockReturnValue(
      baseQueryResult({
        data: { pages: [{ data: [], meta: { hasMore: false } }], pageParams: [undefined] },
      }),
    );

    await render(
      <I18nextProvider i18n={i18n}>
        <HomeScreen />
      </I18nextProvider>,
    );

    expect(screen.getByTestId('content-list-empty')).toBeTruthy();
  });

  it('shows the translated error code when the feed request fails', async () => {
    const { KnowHubApiError } = jest.requireActual('../api/public');
    mockUseContentList.mockReturnValue(
      baseQueryResult({ isError: true, error: new KnowHubApiError('INTERNAL_ERROR') }),
    );

    await render(
      <I18nextProvider i18n={i18n}>
        <HomeScreen />
      </I18nextProvider>,
    );

    expect(screen.getByTestId('content-list-error')).toBeTruthy();
  });
});
