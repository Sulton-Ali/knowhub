import { createAuthClient } from 'better-auth/react';

import { authClientOptions } from './client';
import { readAuthToken, writeAuthToken } from './token-storage';

// `../config` reads `Constants.expoConfig.extra.{apiUrl,webUrl}` at import time
// (`../config.ts`, pulled in transitively by `./client`); `app.config.ts` never runs
// under Jest, so `expo-constants` needs a stand-in.
jest.mock('expo-constants', () => ({
  __esModule: true,
  default: {
    expoConfig: { extra: { apiUrl: 'http://localhost:3000', webUrl: 'http://localhost:4200' } },
  },
}));

jest.mock('./token-storage', () => ({
  readAuthToken: jest.fn(),
  writeAuthToken: jest.fn(),
  clearAuthToken: jest.fn(),
}));

const mockedReadAuthToken = readAuthToken as jest.MockedFunction<typeof readAuthToken>;
const mockedWriteAuthToken = writeAuthToken as jest.MockedFunction<typeof writeAuthToken>;

function jsonResponse(body: unknown, extraHeaders?: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json', ...extraHeaders },
  });
}

/**
 * Builds a client from the SAME options `./client.ts` uses for the real singleton —
 * `authClientOptions` — swapping in a `customFetchImpl` that captures the outgoing
 * `init` so each test can inspect exactly what left the app, without touching
 * `globalThis.fetch` or the module-level `authClient` singleton.
 */
function buildTestClient(customFetchImpl: jest.Mock) {
  return createAuthClient({
    ...authClientOptions,
    fetchOptions: {
      ...authClientOptions.fetchOptions,
      customFetchImpl: customFetchImpl as unknown as typeof fetch,
    },
  });
}

describe('authClientOptions (via a test client with a captured customFetchImpl)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('sends credentials: omit on every request', async () => {
    mockedReadAuthToken.mockResolvedValue(null);
    const fetchImpl = jest.fn().mockResolvedValue(jsonResponse({}));
    const client = buildTestClient(fetchImpl);

    await client.getSession();

    const [, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    expect(init.credentials).toBe('omit');
  });

  it('attaches Authorization: Bearer <token> when the store has one', async () => {
    mockedReadAuthToken.mockResolvedValue('the-stored-token');
    const fetchImpl = jest.fn().mockResolvedValue(jsonResponse({}));
    const client = buildTestClient(fetchImpl);

    await client.getSession();

    const [, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    const headers = new Headers(init.headers);
    expect(headers.get('Authorization')).toBe('Bearer the-stored-token');
  });

  it('sends no Authorization header when the store has no token', async () => {
    mockedReadAuthToken.mockResolvedValue(null);
    const fetchImpl = jest.fn().mockResolvedValue(jsonResponse({}));
    const client = buildTestClient(fetchImpl);

    await client.getSession();

    const [, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    const headers = new Headers(init.headers);
    expect(headers.has('Authorization')).toBe(false);
  });

  it('writes a set-auth-token response header to the store via onSuccess', async () => {
    mockedReadAuthToken.mockResolvedValue(null);
    const fetchImpl = jest
      .fn()
      .mockResolvedValue(jsonResponse({ redirect: false }, { 'set-auth-token': 'new-token' }));
    const client = buildTestClient(fetchImpl);

    await client.signIn.email({ email: 'student@knowhub.local', password: 'Knowhub-Test-2026!' });

    expect(mockedWriteAuthToken).toHaveBeenCalledWith('new-token');
  });

  it('does not write a token when the response carries no set-auth-token header', async () => {
    mockedReadAuthToken.mockResolvedValue(null);
    const fetchImpl = jest.fn().mockResolvedValue(jsonResponse({}));
    const client = buildTestClient(fetchImpl);

    await client.getSession();

    expect(mockedWriteAuthToken).not.toHaveBeenCalled();
  });
});
