/** KnowHub table names for better-auth core models (ADR-003). */
export const authModelNames = {
  user: { modelName: 'auth_user' },
  session: { modelName: 'auth_session' },
  account: { modelName: 'auth_account' },
  verification: { modelName: 'auth_verification' },
} as const;
