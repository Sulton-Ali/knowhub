import { apiFetch } from './http';
import { clearAuthToken, readAuthToken } from '../auth/token-storage';

// `../config` reads `Constants.expoConfig.extra.apiUrl` at import time (`src/config.ts`);
// `app.config.ts` never runs under Jest, so `expo-constants` needs a stand-in.
jest.mock('expo-constants', () => ({
  __esModule: true,
  default: { expoConfig: { extra: { apiUrl: 'http://localhost:3000' } } },
}));

jest.mock('../auth/token-storage', () => ({
  readAuthToken: jest.fn(),
  writeAuthToken: jest.fn(),
  clearAuthToken: jest.fn(),
}));

const mockedReadAuthToken = readAuthToken as jest.MockedFunction<typeof readAuthToken>;
const mockedClearAuthToken = clearAuthToken as jest.MockedFunction<typeof clearAuthToken>;

describe('apiFetch', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    globalThis.fetch = jest.fn().mockResolvedValue(new Response(null, { status: 200 }));
  });

  it('attaches Authorization: Bearer <token> from secure store', async () => {
    mockedReadAuthToken.mockResolvedValue('the-stored-token');

    await apiFetch('/v1/users/me');

    const [, init] = (globalThis.fetch as jest.Mock).mock.calls[0] as [string, RequestInit];
    const headers = init.headers as Headers;
    expect(headers.get('Authorization')).toBe('Bearer the-stored-token');
  });

  it('sends no Authorization header when no token is stored', async () => {
    mockedReadAuthToken.mockResolvedValue(null);

    await apiFetch('/v1/users/me');

    const [, init] = (globalThis.fetch as jest.Mock).mock.calls[0] as [string, RequestInit];
    const headers = init.headers as Headers;
    expect(headers.has('Authorization')).toBe(false);
  });

  it('requests the API_URL-prefixed path', async () => {
    mockedReadAuthToken.mockResolvedValue(null);

    await apiFetch('/v1/users/me');

    const [url] = (globalThis.fetch as jest.Mock).mock.calls[0] as [string, RequestInit];
    expect(url).toBe('http://localhost:3000/v1/users/me');
  });

  it('clears the stored token on a 401 response', async () => {
    mockedReadAuthToken.mockResolvedValue('a-now-revoked-token');
    globalThis.fetch = jest.fn().mockResolvedValue(new Response(null, { status: 401 }));

    await apiFetch('/v1/users/me');

    expect(mockedClearAuthToken).toHaveBeenCalledTimes(1);
  });

  it('does not clear the stored token on a successful response', async () => {
    mockedReadAuthToken.mockResolvedValue('a-good-token');

    await apiFetch('/v1/users/me');

    expect(mockedClearAuthToken).not.toHaveBeenCalled();
  });
});
