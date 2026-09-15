import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { I18nextProvider } from 'react-i18next';

// `src/config.ts` reads `Constants.expoConfig.extra`, unpopulated under `jest-expo` (see
// `public.test.ts`'s identical comment).
jest.mock('../config', () => ({ API_URL: 'http://localhost:3000' }));

import i18n from '../i18n';
import { useSearch } from './public';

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

const emptyBody = {
  data: [],
  meta: { nextCursor: undefined, hasMore: false, totalHits: 0, degraded: false },
};

describe('useSearch — enabled gating (docs/05-API.md § Search, ADR-002)', () => {
  let queryClient: QueryClient;

  afterEach(() => {
    queryClient.clear();
    queryClient.unmount();
  });

  it('never fetches for a query under 2 characters', async () => {
    const mock = mockFetchOnce({ ok: true, body: emptyBody });
    const wrapper = createWrapper();
    queryClient = wrapper.queryClient;

    const { result } = await renderHook(() => useSearch('k'), { wrapper: wrapper.Wrapper });

    expect(result.current.fetchStatus).toBe('idle');
    expect(mock).not.toHaveBeenCalled();
  });

  it('fetches GET /search with q and the categoryId facet once the query reaches 2 characters', async () => {
    const mock = mockFetchOnce({ ok: true, body: emptyBody });
    const wrapper = createWrapper();
    queryClient = wrapper.queryClient;

    const { result } = await renderHook(
      () => useSearch('kitob', { categoryId: '0192b2e0-0000-7000-8000-000000000099' }),
      { wrapper: wrapper.Wrapper },
    );

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    const [url] = mock.mock.calls[0] as [string];
    expect(url).toContain('/v1/search?');
    expect(url).toContain('q=kitob');
    expect(url).toContain('categoryId=0192b2e0-0000-7000-8000-000000000099');
  });

  it('stays disabled when the caller passes options.enabled: false, even with a valid query', async () => {
    const mock = mockFetchOnce({ ok: true, body: emptyBody });
    const wrapper = createWrapper();
    queryClient = wrapper.queryClient;

    const { result } = await renderHook(() => useSearch('kitob', {}, { enabled: false }), {
      wrapper: wrapper.Wrapper,
    });

    expect(result.current.fetchStatus).toBe('idle');
    expect(mock).not.toHaveBeenCalled();
  });
});
