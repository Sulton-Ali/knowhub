import { describe, expect, it, vi } from 'vitest';

import type { Db } from '../db/client';
import { createBetterAuthOptions } from './create-better-auth';

describe('createBetterAuthOptions', () => {
  const integrations = {
    emailQueue: {
      enqueueVerificationEmail: vi.fn(),
      enqueuePasswordResetEmail: vi.fn(),
    },
    signupProvisioning: {
      provisionOnSignup: vi.fn(),
    },
  };

  const env = {
    betterAuthSecret: 'test-secret-at-least-thirty-two-chars',
    betterAuthUrl: 'http://localhost:3000',
    nodeEnv: 'test' as const,
    accessTokenTtl: '15m',
    refreshTokenTtl: '30d',
    corsOrigins: ['http://localhost:4200'],
  };

  it('configures uuid database id generation', () => {
    const options = createBetterAuthOptions({} as Db, env, integrations);

    expect(options.advanced?.database?.generateId).toBe('uuid');
  });

  it('requires email verification and queues verify and reset mail', () => {
    const options = createBetterAuthOptions({} as Db, env, integrations);

    expect(options.emailAndPassword?.requireEmailVerification).toBe(true);
    expect(options.emailVerification?.sendVerificationEmail).toBeTypeOf('function');
    expect(options.emailAndPassword?.sendResetPassword).toBeTypeOf('function');
  });

  it('sets cross-site session cookies and bearer jwt refresh path', () => {
    const options = createBetterAuthOptions({} as Db, env, integrations);

    expect(options.advanced?.defaultCookieAttributes).toMatchObject({
      httpOnly: true,
      secure: true,
      sameSite: 'none',
    });
    expect(options.plugins?.map((plugin) => plugin.id)).toEqual(['bearer', 'jwt']);
    expect(options.session?.expiresIn).toBe(2_592_000);
  });
});
