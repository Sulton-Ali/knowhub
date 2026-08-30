import { HttpParams } from '@angular/common/http';

/**
 * Serializes a flat query object into `HttpParams`, skipping undefined values. Booleans
 * serialize to the literal strings `'true'`/`'false'` — matching how the API's own
 * `z.preprocess` query schemas read a boolean flag (e.g. `meNotificationsQuerySchema`'s
 * `unreadOnly`, `packages/contracts/src/notifications.ts`).
 */
export function buildQueryParams(
  query: Record<string, string | number | boolean | undefined>,
): HttpParams {
  let params = new HttpParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined) {
      params = params.set(key, String(value));
    }
  }
  return params;
}
