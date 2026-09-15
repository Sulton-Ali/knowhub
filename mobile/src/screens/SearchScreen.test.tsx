import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { I18nextProvider } from 'react-i18next';

import i18n from '../i18n';
import SearchScreen from '../../app/(tabs)/search';
import { useCategories, useSearch } from '../api/public';

// `src/config.ts` reads `Constants.expoConfig.extra.apiUrl` (see `HomeScreen.test.tsx`'s
// identical comment).
jest.mock('../config', () => ({ API_URL: 'http://localhost:3000' }));

// The Search tab (Phase 8 M7) — `useSearch`/`useCategories` (TanStack Query) are mocked
// so this test exercises rendering and the 300ms debounce only, matching
// `HomeScreen.test.tsx`'s pattern. Real timers throughout (not `jest.useFakeTimers()`):
// `useDebouncedValue`'s own tests already cover the timer behaviour in isolation, and
// mixing fake timers with RNTL's async `render`/`act` here was flaky in practice — a
// real 300ms wait, polled for by `waitFor`, is simpler and just as reliable.
jest.mock('../api/public', () => ({
  ...jest.requireActual('../api/public'),
  useSearch: jest.fn(),
  useCategories: jest.fn(),
}));

const mockUseSearch = useSearch as jest.Mock;
const mockUseCategories = useCategories as jest.Mock;

function baseSearchResult(overrides: Partial<ReturnType<typeof useSearch>> = {}) {
  return {
    data: undefined,
    isLoading: false,
    isError: false,
    error: null,
    refetch: jest.fn(),
    ...overrides,
  };
}

describe('SearchScreen', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('uz');
    mockUseSearch.mockReset();
    mockUseCategories.mockReset();
    mockUseCategories.mockReturnValue({ data: { data: [], meta: { hasMore: false } } });
    mockUseSearch.mockReturnValue(baseSearchResult());
  });

  it('shows the idle hint before the query reaches 2 characters', async () => {
    await render(
      <I18nextProvider i18n={i18n}>
        <SearchScreen />
      </I18nextProvider>,
    );

    expect(screen.getByTestId('search-idle')).toBeTruthy();
  });

  it('groups results into Content and Library sections once the debounced query is ready', async () => {
    mockUseSearch.mockReturnValue(
      baseSearchResult({
        data: {
          data: [
            {
              kind: 'content',
              id: 'c1',
              type: 'post',
              title: 'Kontent natijasi',
              summary: 'Qisqacha.',
              slug: 'kontent-natijasi',
              locale: 'uz',
            },
            {
              kind: 'library',
              id: 'l1',
              itemType: 'book',
              title: 'Kutubxona natijasi',
              url: 'https://example.com/book',
            },
          ],
          meta: { nextCursor: undefined, hasMore: false, totalHits: 2, degraded: false },
        },
      }),
    );

    await render(
      <I18nextProvider i18n={i18n}>
        <SearchScreen />
      </I18nextProvider>,
    );
    fireEvent.changeText(screen.getByTestId('search-input'), 'kitob');

    await waitFor(() => expect(screen.getByTestId('search-results-content')).toBeTruthy());
    expect(screen.getByTestId('search-results-library')).toBeTruthy();
    expect(screen.getByText('Kontent natijasi')).toBeTruthy();
    expect(screen.getByText('Kutubxona natijasi')).toBeTruthy();
  });

  it('shows the empty state when a ready query returns no results', async () => {
    mockUseSearch.mockReturnValue(
      baseSearchResult({
        data: {
          data: [],
          meta: { nextCursor: undefined, hasMore: false, totalHits: 0, degraded: false },
        },
      }),
    );

    await render(
      <I18nextProvider i18n={i18n}>
        <SearchScreen />
      </I18nextProvider>,
    );
    fireEvent.changeText(screen.getByTestId('search-input'), 'kitob');

    await waitFor(() => expect(screen.getByTestId('search-empty')).toBeTruthy());
  });

  it('shows the translated error state when the search request fails', async () => {
    const { KnowHubApiError } = jest.requireActual('../api/public');
    mockUseSearch.mockReturnValue(
      baseSearchResult({ isError: true, error: new KnowHubApiError('INTERNAL_ERROR') }),
    );

    await render(
      <I18nextProvider i18n={i18n}>
        <SearchScreen />
      </I18nextProvider>,
    );
    fireEvent.changeText(screen.getByTestId('search-input'), 'kitob');

    await waitFor(() => expect(screen.getByTestId('search-error')).toBeTruthy());
  });
});
