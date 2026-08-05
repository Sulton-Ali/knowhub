import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import type { BetterAuthOptions } from 'better-auth';

import { authDrizzleSchema } from './auth-drizzle-schema';
import type { Db } from '../db/client';
import { authModelNames } from './auth-model-names';

export type BetterAuthEnv = {
  betterAuthSecret: string;
  betterAuthUrl: string;
};

export function createBetterAuthOptions(db: Db, env: BetterAuthEnv): BetterAuthOptions {
  return {
    secret: env.betterAuthSecret,
    baseURL: env.betterAuthUrl,
    basePath: '/auth',
    database: drizzleAdapter(db, {
      provider: 'pg',
      schema: authDrizzleSchema,
    }),
    emailAndPassword: {
      enabled: true,
    },
    advanced: {
      database: {
        generateId: 'uuid',
      },
    },
    ...authModelNames,
  };
}

export function createBetterAuth(db: Db, env: BetterAuthEnv) {
  return betterAuth(createBetterAuthOptions(db, env));
}

export type KnowHubAuth = ReturnType<typeof createBetterAuth>;
