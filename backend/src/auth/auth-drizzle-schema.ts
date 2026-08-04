import * as generated from '../db/schema/auth.schema';

/** Maps CLI-generated `auth_*` tables to better-auth drizzle adapter model keys. */
export const authDrizzleSchema = {
  user: generated.auth_user,
  session: generated.auth_session,
  account: generated.auth_account,
  verification: generated.auth_verification,
  userRelations: generated.auth_userRelations,
  sessionRelations: generated.auth_sessionRelations,
  accountRelations: generated.auth_accountRelations,
} as const;
