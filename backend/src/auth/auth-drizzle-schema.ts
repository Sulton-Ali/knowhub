import * as generated from '../db/schema/auth.schema';

/** Keys must match `authModelNames.*.modelName` — the drizzle adapter indexes schema by model name. */
export const authDrizzleSchema = {
  auth_user: generated.auth_user,
  auth_session: generated.auth_session,
  auth_account: generated.auth_account,
  auth_verification: generated.auth_verification,
  auth_userRelations: generated.auth_userRelations,
  auth_sessionRelations: generated.auth_sessionRelations,
  auth_accountRelations: generated.auth_accountRelations,
} as const;
