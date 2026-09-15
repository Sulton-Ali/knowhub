import { z } from 'zod';

// `src/config.ts` reads `Constants.expoConfig.extra.apiUrl`, which `jest-expo`'s
// `expo-constants` mock does not populate — mocked here rather than in `config.ts` itself
// (shared infra outside this task's helper) to keep this test self-contained.
jest.mock('../config', () => ({ API_URL: 'http://localhost:3000' }));

import { fetchPublicJson, KnowHubApiError } from './public';

function mockFetchOnce(response: { ok: boolean; status?: number; body: unknown }): jest.Mock {
  const mock = jest.fn().mockResolvedValue({
    ok: response.ok,
    status: response.status ?? (response.ok ? 200 : 400),
    json: () => Promise.resolve(response.body),
  });
  globalThis.fetch = mock as unknown as typeof fetch;
  return mock;
}

const itemSchema = z.object({ id: z.string(), title: z.string() });

describe('fetchPublicJson', () => {
  it('sends Accept-Language from the requested locale', async () => {
    const mock = mockFetchOnce({ ok: true, body: { id: '1', title: 'Hello' } });

    await fetchPublicJson('/v1/content/hello', itemSchema, { locale: 'ru' });

    const [, init] = mock.mock.calls[0] as [string, RequestInit];
    expect((init.headers as Record<string, string>)['Accept-Language']).toBe('ru');
  });

  it('appends non-empty search params to the URL', async () => {
    const mock = mockFetchOnce({ ok: true, body: { id: '1', title: 'Hello' } });

    await fetchPublicJson('/v1/content', itemSchema, {
      locale: 'uz',
      searchParams: { type: 'post', tag: undefined, cursor: '' },
    });

    const [url] = mock.mock.calls[0] as [string];
    expect(url).toContain('type=post');
    expect(url).not.toContain('tag=');
    expect(url).not.toContain('cursor=');
  });

  it('throws a KnowHubApiError with the envelope code on a non-2xx response', async () => {
    mockFetchOnce({
      ok: false,
      status: 404,
      body: { error: { code: 'NOT_FOUND', message: 'Not found.' } },
    });

    await expect(
      fetchPublicJson('/v1/content/missing', itemSchema, { locale: 'uz' }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('falls back to INTERNAL_ERROR when an error response has no recognisable envelope', async () => {
    mockFetchOnce({ ok: false, status: 500, body: { oops: true } });

    await expect(
      fetchPublicJson('/v1/content/missing', itemSchema, { locale: 'uz' }),
    ).rejects.toMatchObject({ code: 'INTERNAL_ERROR' });
  });

  it('surfaces INTERNAL_ERROR when a 2xx body fails the Zod schema', async () => {
    mockFetchOnce({ ok: true, body: { id: '1' /* missing title */ } });

    await expect(
      fetchPublicJson('/v1/content/hello', itemSchema, { locale: 'uz' }),
    ).rejects.toThrow(KnowHubApiError);
    await expect(
      fetchPublicJson('/v1/content/hello', itemSchema, { locale: 'uz' }),
    ).rejects.toMatchObject({ code: 'INTERNAL_ERROR' });
  });
});
