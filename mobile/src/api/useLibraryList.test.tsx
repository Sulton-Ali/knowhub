import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { I18nextProvider } from 'react-i18next';

// `src/config.ts` reads `Constants.expoConfig.extra`, unpopulated under `jest-expo` (see
// `public.test.ts`'s identical comment).
jest.mock('../config', () => ({ API_URL: 'http://localhost:3000' }));

import i18n from '../i18n';
import { KnowHubApiError, useLibraryItem, useLibraryList } from './public';

function mockFetchOnce(response: { ok: boolean; status?: number; body: unknown }): jest.Mock {
  const mock = jest.fn().mockResolvedValue({
    ok: response.ok,
    status: response.status ?? (response.ok ? 200 : 400),
    json: () => Promise.resolve(response.body),
  });
  globalThis.fetch = mock as unknown as typeof fetch;
  return mock;
}

function createWrapper() {
  // Same `gcTime: 0` + `clear()`/`unmount()` teardown as `useContentList.test.tsx` — stops
  // TanStack Query's gc timers from keeping the Jest process alive.
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  function Wrapper({ children }: { children: ReactNode }) {
    return (
      <I18nextProvider i18n={i18n}>
        <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
      </I18nextProvider>
    );
  }
  return { Wrapper, queryClient };
}

describe('useLibraryList — query-string building', () => {
  let queryClient: QueryClient;

  afterEach(() => {
    queryClient.clear();
    queryClient.unmount();
  });

  it('sends itemType/categoryId/contentLocale/q plus the hook-managed limit', async () => {
    const mock = mockFetchOnce({ ok: true, body: { data: [], meta: { hasMore: false } } });
    const wrapper = createWrapper();
    queryClient = wrapper.queryClient;

    const { result } = await renderHook(
      () =>
        useLibraryList({
          itemType: 'book',
          categoryId: '0192b2e0-0000-7000-8000-000000000099',
          contentLocale: 'ru',
          q: 'kitob',
        }),
      { wrapper: wrapper.Wrapper },
    );

    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    const [url] = mock.mock.calls[0] as [string];
    expect(url).toContain('/v1/library?');
    expect(url).toContain('itemType=book');
    expect(url).toContain('categoryId=0192b2e0-0000-7000-8000-000000000099');
    expect(url).toContain('contentLocale=ru');
    expect(url).toContain('q=kitob');
    expect(url).toContain('limit=20');
    expect(url).not.toContain('cursor=');
  });

  it('does not throw at render time for an invalid categoryId, and settles into VALIDATION_FAILED', async () => {
    const wrapper = createWrapper();
    queryClient = wrapper.queryClient;

    const { result } = await renderHook(() => useLibraryList({ categoryId: 'not-a-uuid' }), {
      wrapper: wrapper.Wrapper,
    });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error).toBeInstanceOf(KnowHubApiError);
    expect((result.current.error as KnowHubApiError).code).toBe('VALIDATION_FAILED');
  });
});

describe('useLibraryItem', () => {
  let queryClient: QueryClient;

  afterEach(() => {
    queryClient.clear();
    queryClient.unmount();
  });

  it('fetches GET /library/{id} and parses the detail response', async () => {
    const body = {
      id: '0192b2e0-0000-7000-8000-000000000001',
      itemType: 'law',
      categoryId: '0192b2e0-0000-7000-8000-000000000099',
      submittedBy: '0192b2e0-0000-7000-8000-000000000002',
      url: 'https://example.com/law',
      sourceName: null,
      authorName: null,
      publishedYear: null,
      contentLocale: null,
      locale: 'uz',
      translationFallback: false,
      title: 'Qonun',
      description: 'Tavsif',
      lastCheckedAt: null,
      isReachable: null,
      createdAt: '2026-09-01T10:00:00Z',
      updatedAt: '2026-09-01T10:00:00Z',
    };
    const mock = mockFetchOnce({ ok: true, body });
    const wrapper = createWrapper();
    queryClient = wrapper.queryClient;

    const { result } = await renderHook(
      () => useLibraryItem('0192b2e0-0000-7000-8000-000000000001'),
      {
        wrapper: wrapper.Wrapper,
      },
    );

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data?.title).toBe('Qonun');
    const [url] = mock.mock.calls[0] as [string];
    expect(url).toContain('/v1/library/0192b2e0-0000-7000-8000-000000000001');
  });
});
