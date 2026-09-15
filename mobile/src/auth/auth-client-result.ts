/**
 * better-fetch (used by better-auth's client) returns `{ data, error }` and does not
 * throw by default — mirrors `web/src/app/auth/auth-client-result.ts`.
 */
export function throwIfAuthClientError(result: { data?: unknown; error?: unknown | null }): void {
  if (result.error != null) {
    throw result.error;
  }
}
