/**
 * better-fetch (used by better-auth client) returns `{ data, error }` and does not throw by default.
 */
export function throwIfAuthClientError(result: { data?: unknown; error?: unknown | null }): void {
  if (result.error != null) {
    throw result.error;
  }
}
