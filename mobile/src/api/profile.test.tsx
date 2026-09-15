import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { I18nextProvider } from 'react-i18next';

// `src/config.ts` reads `Constants.expoConfig.extra`, unpopulated under `jest-expo`
// (`./public.test.ts`'s identical comment).
jest.mock('../config', () => ({
  API_URL: 'http://localhost:3000',
  WEB_URL: 'http://localhost:4200',
}));

jest.mock('./http', () => ({ apiFetch: jest.fn() }));

import i18n from '../i18n';
import { apiFetch } from './http';
import { KnowHubApiError } from './public';
import {
  useCertificateDownload,
  useLeaderboard,
  useMyBadges,
  useMyProfile,
  useVerifyCertificate,
} from './profile';

const mockedApiFetch = apiFetch as jest.MockedFunction<typeof apiFetch>;

beforeEach(async () => {
  jest.clearAllMocks();
  await i18n.changeLanguage('en');
});

function fakeResponse(input: {
  ok: boolean;
  status?: number;
  url?: string;
  body?: unknown;
}): Response {
  return {
    ok: input.ok,
    status: input.status ?? (input.ok ? 200 : 400),
    url: input.url ?? '',
    json: () => Promise.resolve(input.body ?? null),
  } as unknown as Response;
}

function createWrapper() {
  // `gcTime: 0` + `queryClient.clear()`/`.unmount()` in `afterEach` — same TanStack
  // Query + Jest leak precedent `./useContentList.test.tsx` documents, extended to
  // `mutations` too (`useCertificateDownload` is a `useMutation`, not covered by that
  // precedent): mutations default to a 5-minute `gcTime` independently of `queries`',
  // which otherwise schedules a real `setTimeout` that outlives the test and hangs Jest.
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { retry: false, gcTime: 0 },
    },
  });
  function Wrapper({ children }: { children: ReactNode }) {
    return (
      <I18nextProvider i18n={i18n}>
        <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
      </I18nextProvider>
    );
  }
  return { Wrapper, queryClient };
}

describe('useMyProfile — GET /me/roles + GET /me/stats', () => {
  let queryClient: QueryClient;

  afterEach(() => {
    queryClient.clear();
    queryClient.unmount();
  });

  it('requests /v1/me/stats and /v1/me/roles and parses totalPoints/rank/roles', async () => {
    mockedApiFetch.mockImplementation((path) => {
      if (path.startsWith('/v1/me/stats')) {
        return Promise.resolve(
          fakeResponse({
            ok: true,
            body: {
              totalPoints: 120,
              testsAttempted: 4,
              testsPassed: 3,
              certificatesCount: 1,
              currentStreakDays: 0,
              longestStreakDays: 0,
              lastActiveDate: null,
              rank: 5,
              updatedAt: '2026-09-01T00:00:00.000Z',
            },
          }),
        );
      }
      return Promise.resolve(fakeResponse({ ok: true, body: { roles: ['student', 'teacher'] } }));
    });

    const wrapper = createWrapper();
    queryClient = wrapper.queryClient;
    const { result } = await renderHook(() => useMyProfile(), { wrapper: wrapper.Wrapper });

    await waitFor(() => expect(result.current.statsLoading).toBe(false));
    await waitFor(() => expect(result.current.rolesLoading).toBe(false));

    expect(result.current.totalPoints).toBe(120);
    expect(result.current.rank).toBe(5);
    expect(result.current.roles).toEqual(['student', 'teacher']);

    const paths = mockedApiFetch.mock.calls.map(([path]) => path);
    expect(paths).toContain('/v1/me/stats');
    expect(paths).toContain('/v1/me/roles');
  });

  it('does not call apiFetch at all when enabled is false (signed out)', async () => {
    const wrapper = createWrapper();
    queryClient = wrapper.queryClient;
    await renderHook(() => useMyProfile({ enabled: false }), { wrapper: wrapper.Wrapper });

    expect(mockedApiFetch).not.toHaveBeenCalled();
  });
});

describe('useMyBadges — GET /me/badges', () => {
  let queryClient: QueryClient;

  afterEach(() => {
    queryClient.clear();
    queryClient.unmount();
  });

  it('sends Accept-Language for the active locale and parses the page', async () => {
    mockedApiFetch.mockResolvedValue(
      fakeResponse({
        ok: true,
        body: {
          data: [
            {
              id: '11111111-1111-4111-8111-111111111111',
              slug: 'first-pass',
              kind: 'automatic',
              iconMediaId: null,
              pointsReward: 10,
              locale: 'en',
              translationFallback: false,
              name: 'First pass',
              description: 'Passed your first test.',
              awardedAt: '2026-09-01T00:00:00.000Z',
              reason: null,
            },
          ],
          meta: { hasMore: false, nextCursor: undefined },
        },
      }),
    );

    const wrapper = createWrapper();
    queryClient = wrapper.queryClient;
    const { result } = await renderHook(() => useMyBadges(), { wrapper: wrapper.Wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    const [path, init] = mockedApiFetch.mock.calls[0] as [string, RequestInit];
    expect(path).toBe('/v1/me/badges');
    expect((init.headers as Record<string, string>)['Accept-Language']).toBe('en');
    expect(result.current.data?.pages[0]?.data[0]?.name).toBe('First pass');
  });
});

describe('useLeaderboard — GET /leaderboard', () => {
  let queryClient: QueryClient;

  afterEach(() => {
    queryClient.clear();
    queryClient.unmount();
  });

  it('builds a global-scope query with no scopeId', async () => {
    mockedApiFetch.mockResolvedValue(
      fakeResponse({
        ok: true,
        body: { data: [], meta: { hasMore: false, nextCursor: undefined } },
      }),
    );

    const wrapper = createWrapper();
    queryClient = wrapper.queryClient;
    const { result } = await renderHook(() => useLeaderboard('global', 'weekly'), {
      wrapper: wrapper.Wrapper,
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    const [path] = mockedApiFetch.mock.calls[0] as [string];
    expect(path).toContain('/v1/leaderboard?');
    expect(path).toContain('scope=global');
    expect(path).toContain('period=weekly');
    expect(path).not.toContain('scopeId');
  });

  it('includes scopeId for a category/teacher scope', async () => {
    mockedApiFetch.mockResolvedValue(
      fakeResponse({
        ok: true,
        body: { data: [], meta: { hasMore: false, nextCursor: undefined } },
      }),
    );

    const wrapper = createWrapper();
    queryClient = wrapper.queryClient;
    const { result } = await renderHook(
      () => useLeaderboard('teacher', 'all_time', '22222222-2222-4222-8222-222222222222'),
      { wrapper: wrapper.Wrapper },
    );

    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    const [path] = mockedApiFetch.mock.calls[0] as [string];
    expect(path).toContain('scope=teacher');
    expect(path).toContain('scopeId=22222222-2222-4222-8222-222222222222');
  });
});

describe('useCertificateDownload — GET /certificates/{id}/download', () => {
  let queryClient: QueryClient;

  afterEach(() => {
    queryClient.clear();
    queryClient.unmount();
  });

  it('resolves the final (post-redirect) URL on a 200 — this is a real 302, not the 202 the task brief guessed', async () => {
    mockedApiFetch.mockResolvedValue(
      fakeResponse({ ok: true, url: 'https://minio.example.com/certs/abc.pdf?sig=xyz' }),
    );

    const wrapper = createWrapper();
    queryClient = wrapper.queryClient;
    const { result } = await renderHook(() => useCertificateDownload('cert-1'), {
      wrapper: wrapper.Wrapper,
    });

    const download = await result.current.mutateAsync();

    expect(download.url).toBe('https://minio.example.com/certs/abc.pdf?sig=xyz');
    expect(mockedApiFetch).toHaveBeenCalledWith('/v1/certificates/cert-1/download');
  });

  it('throws KnowHubApiError CERTIFICATE_NOT_RENDERED on a 409', async () => {
    mockedApiFetch.mockResolvedValue(
      fakeResponse({
        ok: false,
        status: 409,
        body: { error: { code: 'CERTIFICATE_NOT_RENDERED', message: 'Not rendered yet.' } },
      }),
    );

    const wrapper = createWrapper();
    queryClient = wrapper.queryClient;
    const { result } = await renderHook(() => useCertificateDownload('cert-1'), {
      wrapper: wrapper.Wrapper,
    });

    const error: unknown = await result.current.mutateAsync().catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(KnowHubApiError);
    expect(error).toMatchObject({ code: 'CERTIFICATE_NOT_RENDERED' });
  });
});

describe('useVerifyCertificate — GET /certificates/verify/{code} (public)', () => {
  let queryClient: QueryClient;

  afterEach(() => {
    queryClient.clear();
    queryClient.unmount();
  });

  it('requests the public verify endpoint by code and parses the result', async () => {
    // The public helper (`./public.ts`) reads `globalThis.fetch` directly, not `apiFetch`.
    globalThis.fetch = jest.fn().mockResolvedValue(
      fakeResponse({
        ok: true,
        body: {
          code: 'K7H2M9QX4T3B',
          valid: true,
          holderName: 'Aziza Karimova',
          title: 'Constitutional Law',
          issuerName: 'Prof. B. Rakhimov',
          scorePercent: 85,
          issuedAt: '2026-08-04T10:30:00.000Z',
          expiresAt: null,
          revokedAt: null,
        },
      }),
    ) as unknown as typeof fetch;

    const wrapper = createWrapper();
    queryClient = wrapper.queryClient;
    const { result } = await renderHook(() => useVerifyCertificate('K7H2M9QX4T3B'), {
      wrapper: wrapper.Wrapper,
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    const [url] = (globalThis.fetch as jest.Mock).mock.calls[0] as [string];
    expect(url).toContain('/v1/certificates/verify/K7H2M9QX4T3B');
    expect(result.current.data?.holderName).toBe('Aziza Karimova');
  });
});
