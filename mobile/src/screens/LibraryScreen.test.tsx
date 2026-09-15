import type { LibraryListItem } from '@knowhub/contracts';
import { render, screen } from '@testing-library/react-native';
import { I18nextProvider } from 'react-i18next';

import i18n from '../i18n';
import LibraryScreen from '../../app/(tabs)/library';
import { useCategories, useLibraryList } from '../api/public';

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

const mockUseLibraryList = useLibraryList as jest.Mock;
const mockUseCategories = useCategories as jest.Mock;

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

describe('LibraryScreen', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('uz');
    mockUseLibraryList.mockReset();
    mockUseCategories.mockReset();
    mockUseCategories.mockReturnValue({ data: { data: [], meta: { hasMore: false } } });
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
    mockUseLibraryList.mockReturnValue(
      baseQueryResult({
        data: { pages: [{ data: [], meta: { hasMore: false } }], pageParams: [undefined] },
      }),
    );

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
});
