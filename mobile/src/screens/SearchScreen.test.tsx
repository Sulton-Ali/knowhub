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
//
// A console "not wrapped in act(...)" warning can still print for the debounce's own
// `setTimeout` firing between `waitFor` polls (phase-8/m7 review, MINOR 8) — tried
// wrapping the wait itself in an explicit `act(async () => { await delay })` to silence
// it, but that produced "overlapping act() calls" and broke `screen` for every test
// after the first (confirmed empirically, reverted). `waitFor` already re-queries and
// re-asserts on every poll, so the warning is cosmetic, not a real flush gap; each test
// below waits for the actual post-debounce state before asserting anything else.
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

const categoryFixture = {
  id: 'cat-1',
  slug: 'math',
  depth: 0,
  sortOrder: 0,
  icon: null,
  isActive: true,
  name: 'Matematika',
  description: null,
  children: [],
};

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

  it('shows the degraded banner when meta.degraded is true (MAJOR 1)', async () => {
    mockUseSearch.mockReturnValue(
      baseSearchResult({
        data: {
          data: [
            {
              kind: 'content',
              id: 'c1',
              type: 'post',
              title: 'Kontent natijasi',
              summary: null,
              slug: 'kontent-natijasi',
              locale: 'uz',
            },
          ],
          meta: { nextCursor: undefined, hasMore: false, totalHits: 1, degraded: true },
        },
      }),
    );

    await render(
      <I18nextProvider i18n={i18n}>
        <SearchScreen />
      </I18nextProvider>,
    );
    fireEvent.changeText(screen.getByTestId('search-input'), 'kitob');

    await waitFor(() => expect(screen.getByTestId('search-degraded-banner')).toBeTruthy());
  });

  it('does not show the degraded banner when meta.degraded is false', async () => {
    mockUseSearch.mockReturnValue(
      baseSearchResult({
        data: {
          data: [
            {
              kind: 'content',
              id: 'c1',
              type: 'post',
              title: 'Kontent natijasi',
              summary: null,
              slug: 'kontent-natijasi',
              locale: 'uz',
            },
          ],
          meta: { nextCursor: undefined, hasMore: false, totalHits: 1, degraded: false },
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
    expect(screen.queryByTestId('search-degraded-banner')).toBeNull();
  });

  it('passes the debounced query to useSearch, not every keystroke (MINOR 10)', async () => {
    await render(
      <I18nextProvider i18n={i18n}>
        <SearchScreen />
      </I18nextProvider>,
    );

    fireEvent.changeText(screen.getByTestId('search-input'), 'kitob');

    // Right after typing, the debounce hasn't settled yet — the hook still sees the
    // pre-update (empty) query.
    expect(mockUseSearch.mock.calls.at(-1)?.[0]).toBe('');

    await waitFor(() => expect(mockUseSearch.mock.calls.at(-1)?.[0]).toBe('kitob'));
  });

  it('passes the pressed category chip as a facet to useSearch (MINOR 9)', async () => {
    mockUseCategories.mockReturnValue({
      data: { data: [categoryFixture], meta: { hasMore: false } },
    });

    await render(
      <I18nextProvider i18n={i18n}>
        <SearchScreen />
      </I18nextProvider>,
    );

    fireEvent.press(screen.getByTestId('category-chip-cat-1'));

    await waitFor(() =>
      expect(mockUseSearch.mock.calls.at(-1)?.[1]).toMatchObject({ categoryId: 'cat-1' }),
    );
  });
});
