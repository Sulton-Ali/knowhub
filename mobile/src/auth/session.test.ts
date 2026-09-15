import { dropSession, signOut } from './session';
import { clearAuthToken } from './token-storage';

const mockSignOut = jest.fn();
const mockSessionAtomGet = jest.fn(() => ({
  data: { user: { id: '1' } },
  error: null,
  isPending: false,
  isRefetching: false,
}));
const mockSessionAtomSet = jest.fn();

jest.mock('./client', () => ({
  authClient: {
    signOut: () => mockSignOut(),
    $store: {
      atoms: {
        session: {
          get: () => mockSessionAtomGet(),
          set: (value: unknown) => mockSessionAtomSet(value),
        },
      },
    },
  },
}));

jest.mock('./token-storage', () => ({
  clearAuthToken: jest.fn(),
  readAuthToken: jest.fn(),
  writeAuthToken: jest.fn(),
}));

const mockedClearAuthToken = clearAuthToken as jest.MockedFunction<typeof clearAuthToken>;

describe('dropSession', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('clears the stored token and resets the session atom to signed-out', async () => {
    await dropSession();

    expect(mockedClearAuthToken).toHaveBeenCalledTimes(1);
    expect(mockSessionAtomSet).toHaveBeenCalledWith(
      expect.objectContaining({ data: null, error: null, isPending: false, isRefetching: false }),
    );
  });
});

describe('signOut', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('clears the stored token when the server call succeeds', async () => {
    mockSignOut.mockResolvedValue({ data: { success: true }, error: null });

    await signOut();

    expect(mockedClearAuthToken).toHaveBeenCalledTimes(1);
  });

  it('still clears the stored token when the server returns an error result', async () => {
    mockSignOut.mockResolvedValue({ data: null, error: { code: 'INTERNAL_ERROR' } });

    await expect(signOut()).rejects.toMatchObject({ code: 'INTERNAL_ERROR' });
    expect(mockedClearAuthToken).toHaveBeenCalledTimes(1);
  });

  it('still clears the stored token when the network call rejects outright', async () => {
    mockSignOut.mockRejectedValue(new Error('network down'));

    await expect(signOut()).rejects.toThrow('network down');
    expect(mockedClearAuthToken).toHaveBeenCalledTimes(1);
  });
});
