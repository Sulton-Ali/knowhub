export type VerifyEmailQueryOutcome =
  | { kind: 'redirect-error'; errorCode: string }
  | { kind: 'redirect-success' }
  | { kind: 'verify-with-token'; token: string };

/**
 * After the API verifies an email link it redirects to the SPA callback without a token.
 * Failures arrive as `?error=` from better-auth.
 */
export function interpretVerifyEmailQuery(params: {
  token: string | null;
  error: string | null;
}): VerifyEmailQueryOutcome {
  const errorCode = params.error?.trim();
  if (errorCode) {
    return { kind: 'redirect-error', errorCode };
  }

  const token = params.token?.trim();
  if (token) {
    return { kind: 'verify-with-token', token };
  }

  return { kind: 'redirect-success' };
}
