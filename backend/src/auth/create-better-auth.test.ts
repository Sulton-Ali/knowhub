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
    mobileTrustedOrigins: ['knowhub://'],
  };

  it('configures uuid database id generation', () => {
    const options = createBetterAuthOptions({} as Db, env, integrations);

    expect(options.advanced?.database?.generateId).toBeTypeOf('function');
  });

  it('allows sign-in without verified email and queues verify and reset mail', () => {
    const options = createBetterAuthOptions({} as Db, env, integrations);

    expect(options.emailAndPassword?.requireEmailVerification).toBe(false);
    expect(options.emailVerification?.sendOnSignUp).toBe(true);
    expect(options.emailVerification?.sendVerificationEmail).toBeTypeOf('function');
    expect(options.emailAndPassword?.sendResetPassword).toBeTypeOf('function');
  });

  it('sets lax local session cookies in non-production and the bearer plugin only', () => {
    const options = createBetterAuthOptions({} as Db, env, integrations);

    expect(options.advanced?.useSecureCookies).toBe(false);
    expect(options.advanced?.defaultCookieAttributes).toMatchObject({
      httpOnly: true,
      secure: false,
      sameSite: 'lax',
    });
    expect(options.advanced?.crossSubDomainCookies).toBeUndefined();
    // No `@better-auth/expo` server plugin — owner ruling 2026-09-15: its
    // `expo-authorization-proxy` endpoint is a public open redirect that also plants
    // OAuth state; email+password over `bearer()` doesn't need it (see
    // `native-client-no-origin.test.ts`). Re-add alongside real OAuth wiring.
    expect(options.plugins?.map((plugin) => plugin.id)).toEqual(['bearer']);
    expect(options.session?.expiresIn).toBe(2_592_000);
  });

  it('wires the dateOfBirth guard into databaseHooks.user.create.before', async () => {
    const options = createBetterAuthOptions({} as Db, env, integrations);
    const before = options.databaseHooks?.user?.create?.before;
    expect(before).toBeTypeOf('function');

    await expect(
      before?.(
        {
          id: 'user-id',
          createdAt: new Date(),
          updatedAt: new Date(),
          name: 'Bad Dob',
          email: 'bad@example.com',
          emailVerified: false,
        },
        { body: { dateOfBirth: 'not-a-date' } } as never,
      ),
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  it('trusts both browser CORS origins and mobile app-scheme origins', () => {
    const options = createBetterAuthOptions({} as Db, env, integrations);

    expect(options.trustedOrigins).toEqual(['http://localhost:4200', 'knowhub://']);
  });

  it('sets cross-site session cookies in production', () => {
    const options = createBetterAuthOptions(
      {} as Db,
      { ...env, nodeEnv: 'production' },
      integrations,
    );

    expect(options.advanced?.useSecureCookies).toBe(true);
    expect(options.advanced?.defaultCookieAttributes).toMatchObject({
      httpOnly: true,
      secure: true,
      sameSite: 'none',
    });
    expect(options.advanced?.crossSubDomainCookies).toEqual({
      enabled: true,
      domain: '.knowhub.app',
    });
  });
});
