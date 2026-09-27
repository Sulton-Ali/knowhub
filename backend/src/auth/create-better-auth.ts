import { randomUUID } from 'node:crypto';

import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { bearer } from 'better-auth/plugins/bearer';
import type { BetterAuthOptions } from 'better-auth';

import { authDrizzleSchema } from './auth-drizzle-schema';
import type { Db } from '../db/client';
import { authModelNames } from './auth-model-names';
import { parseDurationToSeconds } from './auth-duration';
import {
  assertValidSignupDateOfBirth,
  parseSignupProfileFromAuthContext,
} from './auth-signup-context';
import type { AuthEmailQueueBridge } from './auth-email-queue.bridge';
import type { UsersSignupProvisioningService } from '../users/users-signup-provisioning.service';

export type BetterAuthEnv = {
  betterAuthSecret: string;
  betterAuthUrl: string;
  nodeEnv: 'development' | 'production' | 'test';
  accessTokenTtl: string;
  refreshTokenTtl: string;
  corsOrigins: string[];
  mobileTrustedOrigins: string[];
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
  const isProduction = env.nodeEnv === 'production';

  return {
    secret: env.betterAuthSecret,
    baseURL: env.betterAuthUrl,
    basePath: '/auth',
    // Browser origins (cookie transport) plus the Expo app scheme (`knowhub://`).
    // React Native's `fetch` sends no `Origin`/`Referer`/`Sec-Fetch-*` headers, so
    // better-auth's own origin check (`validateFormCsrf` in
    // `better-auth/dist/api/middlewares/origin-check.mjs`) never runs for a bearer
    // sign-in from the app today — this list matters once OAuth needs the
    // `@better-auth/expo` server plugin back (owner ruling 2026-09-15: dropped for now,
    // see that plugin's `expo-authorization-proxy` open-redirect finding) —
    // docs/05-API.md § Authentication.
    trustedOrigins: [...env.corsOrigins, ...env.mobileTrustedOrigins],
    database: drizzleAdapter(db, {
      provider: 'pg',
      schema: authDrizzleSchema,
    }),
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: false,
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
        // Text PKs without `DEFAULT gen_random_uuid()` — app must assign UUIDs (pg adapter sets supportsUUIDs).
        generateId: () => randomUUID(),
      },
      useSecureCookies: isProduction,
      defaultCookieAttributes: isProduction
        ? {
            httpOnly: true,
            secure: true,
            sameSite: 'none',
          }
        : {
            httpOnly: true,
            secure: false,
            sameSite: 'lax',
          },
      ...(isProduction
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
          before: async (_user, context) => {
            assertValidSignupDateOfBirth(context);
          },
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
    // `bearer()` issues/consumes the mobile session token (`set-auth-token` /
    // `Authorization: Bearer`) — see `native-client-no-origin.test.ts` for why the
    // server-side `@better-auth/expo` plugin isn't needed for email+password today.
    plugins: [bearer()],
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
