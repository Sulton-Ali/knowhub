import { describe, expect, it, vi } from 'vitest';

vi.mock('better-auth/client', () => ({
  createAuthClient: vi.fn(() => ({})),
}));

import { createAuthClient } from 'better-auth/client';

import { createKnowhubAuthClient } from './create-knowhub-auth-client';

describe('createKnowhubAuthClient', () => {
  it('targets KnowHub /auth routes instead of the default /api/auth prefix', () => {
    createKnowhubAuthClient('http://localhost:3000', () => 'en');

    expect(createAuthClient).toHaveBeenCalledWith(
      expect.objectContaining({
        baseURL: 'http://localhost:3000',
        basePath: '/auth',
      }),
    );
  });
});
