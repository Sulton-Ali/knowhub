import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { bearer } from 'better-auth/plugins/bearer';
import { jwt } from 'better-auth/plugins/jwt';
import type { BetterAuthOptions } from 'better-auth';

import { authDrizzleSchema } from './auth-drizzle-schema';
import type { Db } from '../db/client';
import { authModelNames } from './auth-model-names';
import { parseDurationToSeconds } from './auth-duration';
import { parseSignupProfileFromAuthContext } from './auth-signup-context';
import type { AuthEmailQueueBridge } from './auth-email-queue.bridge';
import type { UsersSignupProvisioningService } from '../users/users-signup-provisioning.service';

export type BetterAuthEnv = {
  betterAuthSecret: string;
  betterAuthUrl: string;
  nodeEnv: 'development' | 'production' | 'test';
  accessTokenTtl: string;
  refreshTokenTtl: string;
  corsOrigins: string[];
};

export type BetterAuthIntegrations = {
  emailQueue: Pick<AuthEmailQueueBridge, 'enqueueVerificationEmail' | 'enqueuePasswordResetEmail'>;
  signupProvisioning: Pick<UsersSignupProvisioningService, 'provisionOnSignup'>;
};

export function createBetterAuthOptions(
  db: Db,
  env: BetterAuthEnv,
  integrations: BetterAuthIntegrations,
): BetterAuthOptions {
  const sessionExpiresIn = parseDurationToSeconds(env.refreshTokenTtl);
  const productionCookies = env.nodeEnv === 'production';

  return {
    secret: env.betterAuthSecret,
    baseURL: env.betterAuthUrl,
    basePath: '/auth',
    trustedOrigins: env.corsOrigins,
    database: drizzleAdapter(db, {
      provider: 'pg',
      schema: authDrizzleSchema,
    }),
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: true,
      sendResetPassword: async ({ user, url }, request) => {
        await integrations.emailQueue.enqueuePasswordResetEmail({
          email: user.email,
          url,
          request,
        });
      },
    },
    emailVerification: {
      sendOnSignUp: true,
      sendVerificationEmail: async ({ user, url }, request) => {
        await integrations.emailQueue.enqueueVerificationEmail({
          email: user.email,
          url,
          request,
        });
      },
    },
    advanced: {
      database: {
        generateId: 'uuid',
      },
      useSecureCookies: true,
      defaultCookieAttributes: {
        httpOnly: true,
        secure: true,
        sameSite: 'none',
      },
      ...(productionCookies
        ? {
            crossSubDomainCookies: {
              enabled: true,
              domain: '.knowhub.app',
            },
          }
        : {}),
    },
    databaseHooks: {
      user: {
        create: {
          after: async (user, context) => {
            if (!user?.id || typeof user.name !== 'string') {
              return;
            }
            const profile = parseSignupProfileFromAuthContext(context, user.name);
            await integrations.signupProvisioning.provisionOnSignup({
              userId: user.id,
              ...profile,
            });
          },
        },
      },
    },
    plugins: [
      bearer(),
      jwt({
        jwt: {
          expirationTime: env.accessTokenTtl,
        },
      }),
    ],
    ...authModelNames,
    session: {
      ...authModelNames.session,
      expiresIn: sessionExpiresIn,
    },
  };
}

export function createBetterAuth(db: Db, env: BetterAuthEnv, integrations: BetterAuthIntegrations) {
  return betterAuth(createBetterAuthOptions(db, env, integrations));
}

export type KnowHubAuth = ReturnType<typeof createBetterAuth>;
