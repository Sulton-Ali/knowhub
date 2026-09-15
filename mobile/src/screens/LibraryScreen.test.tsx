import type { LibraryListItem } from '@knowhub/contracts';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { I18nextProvider } from 'react-i18next';

// `src/config.ts` reads `Constants.expoConfig.extra.apiUrl` (see `HomeScreen.test.tsx`'s
// identical comment) — `../api/public` transitively imports it via `requireActual` below.
jest.mock('../config', () => ({ API_URL: 'http://localhost:3000' }));

// The Library tab (Phase 8 M7) — `useLibraryList`/`useCategories` (TanStack Query) are
// mocked so this test exercises rendering only, matching `HomeScreen.test.tsx`'s pattern.
jest.mock('../api/public', () => ({
  ...jest.requireActual('../api/public'),
  useLibraryList: jest.fn(),
  useCategories: jest.fn(),
}));

// `useLocalSearchParams` is mocked so tests control the `categoryId` route param
// directly (phase-8/m7 review, MAJOR 2) — everything else from `expo-router` (`Link`,
// used by `LibraryCard`) stays real, same as `LibraryDetailScreen.test.tsx`.
jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  useLocalSearchParams: jest.fn(),
}));

import { useLocalSearchParams } from 'expo-router';

import i18n from '../i18n';
import LibraryScreen from '../../app/(tabs)/library';
import { useCategories, useLibraryList } from '../api/public';

const mockUseLibraryList = useLibraryList as jest.Mock;
const mockUseCategories = useCategories as jest.Mock;
const mockUseLocalSearchParams = useLocalSearchParams as jest.Mock;

function baseQueryResult(overrides: Partial<ReturnType<typeof useLibraryList>> = {}) {
  return {
    data: undefined,
    isLoading: false,
    isError: false,
    error: null,
    isRefetching: false,
    refetch: jest.fn(),
    hasNextPage: false,
    isFetchingNextPage: false,
    isFetchNextPageError: false,
    fetchNextPage: jest.fn(),
    ...overrides,
  };
}

function itemFixture(overrides: Partial<LibraryListItem> = {}): LibraryListItem {
  return {
    id: '0192b2e0-0000-7000-8000-000000000001',
    itemType: 'book',
    categoryId: '0192b2e0-0000-7000-8000-000000000099',
    url: 'https://example.com/book',
    sourceName: 'Publisher',
    authorName: 'Author Name',
    publishedYear: 2020,
    contentLocale: 'uz',
    locale: 'uz',
    translationFallback: false,
    title: 'Birinchi kitob',
    description: 'Tavsif.',
    createdAt: '2026-09-01T10:00:00Z',
    ...overrides,
  };
}

function emptyListResult() {
  return baseQueryResult({
    data: { pages: [{ data: [], meta: { hasMore: false } }], pageParams: [undefined] },
  });
}

describe('LibraryScreen', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('uz');
    mockUseLibraryList.mockReset();
    mockUseCategories.mockReset();
    mockUseLocalSearchParams.mockReset();
    mockUseCategories.mockReturnValue({ data: { data: [], meta: { hasMore: false } } });
    mockUseLocalSearchParams.mockReturnValue({});
  });

  it('renders a card per library item', async () => {
    mockUseLibraryList.mockReturnValue(
      baseQueryResult({
        data: {
          pages: [
            {
              data: [
                itemFixture(),
                itemFixture({ id: '2', title: 'Ikkinchi kitob', itemType: 'article' }),
              ],
              meta: { hasMore: false },
            },
          ],
          pageParams: [undefined],
        },
      }),
    );

    await render(
      <I18nextProvider i18n={i18n}>
        <LibraryScreen />
      </I18nextProvider>,
    );

    expect(screen.getByTestId('library-list')).toBeTruthy();
    expect(screen.getByText('Birinchi kitob')).toBeTruthy();
    expect(screen.getByText('Ikkinchi kitob')).toBeTruthy();
  });

  it('shows the empty state when the list has no items', async () => {
    mockUseLibraryList.mockReturnValue(emptyListResult());

    await render(
      <I18nextProvider i18n={i18n}>
        <LibraryScreen />
      </I18nextProvider>,
    );

    expect(screen.getByTestId('library-list-empty')).toBeTruthy();
  });

  it('shows the translated error state when the list request fails', async () => {
    const { KnowHubApiError } = jest.requireActual('../api/public');
    mockUseLibraryList.mockReturnValue(
      baseQueryResult({ isError: true, error: new KnowHubApiError('INTERNAL_ERROR') }),
    );

    await render(
      <I18nextProvider i18n={i18n}>
        <LibraryScreen />
      </I18nextProvider>,
    );

    expect(screen.getByTestId('library-list-error')).toBeTruthy();
  });

  it('re-syncs categoryId from the route param when it changes after mount, without remounting (MAJOR 2)', async () => {
    mockUseLibraryList.mockReturnValue(emptyListResult());
    mockUseLocalSearchParams.mockReturnValue({ categoryId: 'cat-1' });

    const { rerender } = await render(
      <I18nextProvider i18n={i18n}>
        <LibraryScreen />
      </I18nextProvider>,
    );

    await waitFor(() =>
      expect(mockUseLibraryList.mock.calls.at(-1)?.[0]).toMatchObject({ categoryId: 'cat-1' }),
    );

    // The tab stays mounted; only the route param changes (a fresh "back to Library
    // filtered by category" navigation from the detail screen).
    mockUseLocalSearchParams.mockReturnValue({ categoryId: 'cat-2' });
    await rerender(
      <I18nextProvider i18n={i18n}>
        <LibraryScreen />
      </I18nextProvider>,
    );

    await waitFor(() =>
      expect(mockUseLibraryList.mock.calls.at(-1)?.[0]).toMatchObject({ categoryId: 'cat-2' }),
    );
  });

  it('passes the pressed item-type chip to useLibraryList (MINOR 9)', async () => {
    mockUseLibraryList.mockReturnValue(emptyListResult());

    await render(
      <I18nextProvider i18n={i18n}>
        <LibraryScreen />
      </I18nextProvider>,
    );

    fireEvent.press(screen.getByTestId('library-type-chip-book'));

    await waitFor(() =>
      expect(mockUseLibraryList.mock.calls.at(-1)?.[0]).toMatchObject({ itemType: 'book' }),
    );
  });

  it('shows a retry control in the list footer (not a full-list error) when loading the next page fails (MINOR 11)', async () => {
    // `@tanstack/query-core`'s `InfiniteQueryObserver` defines
    // `isFetchNextPageError = isError && fetchDirection === 'forward'` — a next-page
    // failure sets BOTH flags, never `isFetchNextPageError` alone (confirmed by reading
    // `infiniteQueryObserver.ts`; phase-8/m7 review follow-up). The screen must keep
    // rendering the already-loaded list in that combined state, not fall back to the
    // full-list `ErrorState` that `query.isError` alone would otherwise trigger.
    const { KnowHubApiError } = jest.requireActual('../api/public');
    const fetchNextPage = jest.fn();
    mockUseLibraryList.mockReturnValue(
      baseQueryResult({
        data: {
          pages: [{ data: [itemFixture()], meta: { hasMore: true } }],
          pageParams: [undefined],
        },
        hasNextPage: true,
        isError: true,
        isFetchNextPageError: true,
        error: new KnowHubApiError('INTERNAL_ERROR'),
        fetchNextPage,
      }),
    );

    await render(
      <I18nextProvider i18n={i18n}>
        <LibraryScreen />
      </I18nextProvider>,
    );

    expect(screen.queryByTestId('library-list-error')).toBeNull();
    expect(screen.getByTestId('library-list')).toBeTruthy();
    expect(screen.getByText('Birinchi kitob')).toBeTruthy();
    const retry = screen.getByTestId('library-list-load-more-retry');
    fireEvent.press(retry);
    expect(fetchNextPage).toHaveBeenCalled();
  });
});
