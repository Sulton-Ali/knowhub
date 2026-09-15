/**
 * better-auth CLI entry (`npx auth@latest generate --config src/auth/auth.ts`).
 * Runtime uses `createBetterAuth` via Nest `AuthModule`.
 */
import { loadInfraEnvFiles } from '../config/infra-env';
import { createDbClient } from '../db/client';
import { createBetterAuth } from './create-better-auth';

loadInfraEnvFiles();

const databaseUrl =
  process.env['DATABASE_URL'] ?? 'postgresql://knowhub:knowhub@localhost:5432/knowhub';
const { db } = createDbClient(databaseUrl);

const cliIntegrations = {
  emailQueue: {
    enqueueVerificationEmail: async () => {},
    enqueuePasswordResetEmail: async () => {},
  },
  signupProvisioning: {
    provisionOnSignup: async () => {},
  },
};

export const auth = createBetterAuth(
  db,
  {
    betterAuthSecret: process.env['BETTER_AUTH_SECRET'] ?? 'replace-me-with-32-bytes-of-base64',
    betterAuthUrl: process.env['BETTER_AUTH_URL'] ?? 'http://localhost:3000',
    nodeEnv: (process.env['NODE_ENV'] as 'development' | 'production' | 'test') ?? 'development',
    accessTokenTtl: process.env['ACCESS_TOKEN_TTL'] ?? '15m',
    refreshTokenTtl: process.env['REFRESH_TOKEN_TTL'] ?? '30d',
    corsOrigins: (process.env['CORS_ORIGINS'] ?? 'http://localhost:4200').split(','),
    mobileTrustedOrigins: (process.env['MOBILE_TRUSTED_ORIGINS'] ?? 'knowhub://,exp://').split(','),
  },
  cliIntegrations,
);
