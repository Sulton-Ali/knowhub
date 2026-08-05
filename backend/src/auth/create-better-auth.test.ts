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

  it('allows sign-in without verified email and queues verify and reset mail', () => {
    const options = createBetterAuthOptions({} as Db, env, integrations);

    expect(options.emailAndPassword?.requireEmailVerification).toBe(false);
    expect(options.emailVerification?.sendOnSignUp).toBe(true);
    expect(options.emailVerification?.sendVerificationEmail).toBeTypeOf('function');
    expect(options.emailAndPassword?.sendResetPassword).toBeTypeOf('function');
  });

  it('sets cross-site session cookies and bearer plugin only', () => {
    const options = createBetterAuthOptions({} as Db, env, integrations);

    expect(options.advanced?.defaultCookieAttributes).toMatchObject({
      httpOnly: true,
      secure: true,
      sameSite: 'none',
    });
    expect(options.plugins?.map((plugin) => plugin.id)).toEqual(['bearer']);
    expect(options.session?.expiresIn).toBe(2_592_000);
  });
});
