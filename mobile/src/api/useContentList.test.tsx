import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { I18nextProvider } from 'react-i18next';

// `src/config.ts` reads `Constants.expoConfig.extra`, unpopulated under `jest-expo` (see
// `public.test.ts`'s identical comment).
jest.mock('../config', () => ({ API_URL: 'http://localhost:3000' }));

import i18n from '../i18n';
import { KnowHubApiError, useContentList } from './public';

function createWrapper() {
  // `gcTime: 0` + calling `queryClient.clear()`/`.unmount()` in `afterEach` below stops
  // TanStack Query's internal gc timers and focus/online-manager listeners from keeping
  // the Jest process alive after the test run finishes (a well-known react-query +
  // Jest leak otherwise — confirmed empirically: without this, `jest` printed "did not
  // exit one second after the test run" and hung).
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

describe('useContentList — invalid filters (phase-8/m4 review round 3)', () => {
  let queryClient: QueryClient;

  afterEach(() => {
    queryClient.clear();
    queryClient.unmount();
  });

  it('does not throw at render time for a non-UUID authorId, and settles into an error state', async () => {
    // `authorId` reaches here as a raw route param (see `app/teachers/[id].tsx`) — an
    // invalid one used to make `contentListQuerySchema.parse` throw synchronously in the
    // hook body, crashing the whole screen at render time.
    const wrapper = createWrapper();
    queryClient = wrapper.queryClient;
    const { result } = await renderHook(() => useContentList({ authorId: 'not-a-uuid' }), {
      wrapper: wrapper.Wrapper,
    });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error).toBeInstanceOf(KnowHubApiError);
    expect((result.current.error as KnowHubApiError).code).toBe('VALIDATION_FAILED');
  });

  it('does not error for a valid (or absent) authorId shape — only invalid ones', async () => {
    const wrapper = createWrapper();
    queryClient = wrapper.queryClient;
    const { result } = await renderHook(() => useContentList({}, { enabled: false }), {
      wrapper: wrapper.Wrapper,
    });

    // Disabled and never fetched — not an error state either way, just proving the
    // hook body itself never throws for a well-formed (here, empty) filter set.
    expect(result.current.isError).toBe(false);
  });
});
