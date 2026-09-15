import type { LibraryDetailResponse } from '@knowhub/contracts';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { I18nextProvider } from 'react-i18next';
import { Linking } from 'react-native';

// `src/config.ts` reads `Constants.expoConfig.extra` (see `HomeScreen.test.tsx`'s
// identical comment).
jest.mock('../config', () => ({
  API_URL: 'http://localhost:3000',
  WEB_URL: 'http://localhost:4200',
}));

// `<Stack.Screen>` needs a real navigator ancestor to register options against — mocked
// to a no-op, same as `TeacherProfileScreen.test.tsx`.
jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  useLocalSearchParams: jest.fn(),
  Stack: { Screen: () => null },
}));

jest.mock('../api/public', () => ({
  ...jest.requireActual('../api/public'),
  useLibraryItem: jest.fn(),
  useCategories: jest.fn(),
}));

import { useLocalSearchParams } from 'expo-router';

import i18n from '../i18n';
import LibraryDetailScreen from '../../app/library/[id]';
import { useCategories, useLibraryItem } from '../api/public';

const mockUseLocalSearchParams = useLocalSearchParams as jest.Mock;
const mockUseLibraryItem = useLibraryItem as jest.Mock;
const mockUseCategories = useCategories as jest.Mock;

function itemFixture(overrides: Partial<LibraryDetailResponse> = {}): LibraryDetailResponse {
  return {
    id: '0192b2e0-0000-7000-8000-000000000001',
    itemType: 'book',
    categoryId: '0192b2e0-0000-7000-8000-000000000099',
    submittedBy: '0192b2e0-0000-7000-8000-000000000002',
    url: 'https://example.com/book',
    sourceName: 'Publisher',
    authorName: 'Author Name',
    publishedYear: 2020,
    contentLocale: 'uz',
    locale: 'uz',
    translationFallback: false,
    title: 'Birinchi kitob',
    description: 'Tavsif.',
    lastCheckedAt: '2026-09-01T10:00:00Z',
    isReachable: true,
    createdAt: '2026-09-01T10:00:00Z',
    updatedAt: '2026-09-01T10:00:00Z',
    ...overrides,
  };
}

describe('LibraryDetailScreen', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('uz');
    mockUseLocalSearchParams.mockReturnValue({ id: '0192b2e0-0000-7000-8000-000000000001' });
    mockUseLibraryItem.mockReset();
    mockUseCategories.mockReset();
    mockUseCategories.mockReturnValue({ data: { data: [], meta: { hasMore: false } } });
    // `jest.spyOn` on an already-mocked method returns the SAME mock instance rather than
    // a fresh one — without `.mockClear()` here, call history accumulates across tests in
    // this file (confirmed empirically: the MAJOR 3 "blocked" test below was seeing the
    // previous test's call).
    jest.spyOn(Linking, 'openURL').mockClear().mockResolvedValue(true);
  });

  it('renders the item title, description and metadata', async () => {
    mockUseLibraryItem.mockReturnValue({
      data: itemFixture(),
      isLoading: false,
      isError: false,
      error: null,
      refetch: jest.fn(),
    });

    await render(
      <I18nextProvider i18n={i18n}>
        <LibraryDetailScreen />
      </I18nextProvider>,
    );

    expect(screen.getByText('Birinchi kitob')).toBeTruthy();
    expect(screen.getByText('Tavsif.')).toBeTruthy();
    expect(screen.getByText('Publisher')).toBeTruthy();
    expect(screen.getByText('Author Name')).toBeTruthy();
    expect(screen.getByText('2020')).toBeTruthy();
  });

  it('calls Linking.openURL with the item URL when "Open link" is pressed', async () => {
    mockUseLibraryItem.mockReturnValue({
      data: itemFixture(),
      isLoading: false,
      isError: false,
      error: null,
      refetch: jest.fn(),
    });

    await render(
      <I18nextProvider i18n={i18n}>
        <LibraryDetailScreen />
      </I18nextProvider>,
    );

    fireEvent.press(screen.getByTestId('library-open-link'));

    expect(Linking.openURL).toHaveBeenCalledWith('https://example.com/book');
  });

  it('blocks a non-allow-listed URL scheme instead of handing it to Linking.openURL (MAJOR 3)', async () => {
    mockUseLibraryItem.mockReturnValue({
      data: itemFixture({ url: 'javascript:alert(1)' }),
      isLoading: false,
      isError: false,
      error: null,
      refetch: jest.fn(),
    });

    await render(
      <I18nextProvider i18n={i18n}>
        <LibraryDetailScreen />
      </I18nextProvider>,
    );

    fireEvent.press(screen.getByTestId('library-open-link'));

    expect(Linking.openURL).not.toHaveBeenCalled();
  });

  it('keeps the category row (and its link back to the Library tab) when categories fail to load (MINOR 13)', async () => {
    mockUseCategories.mockReturnValue({ data: undefined, isError: true });
    mockUseLibraryItem.mockReturnValue({
      data: itemFixture(),
      isLoading: false,
      isError: false,
      error: null,
      refetch: jest.fn(),
    });

    await render(
      <I18nextProvider i18n={i18n}>
        <LibraryDetailScreen />
      </I18nextProvider>,
    );

    expect(screen.getByTestId('library-category-link')).toBeTruthy();
  });
});
