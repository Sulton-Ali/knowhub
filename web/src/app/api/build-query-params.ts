import { HttpParams } from '@angular/common/http';

/** Serializes a flat query object into `HttpParams`, skipping undefined values. */
export function buildQueryParams(query: Record<string, string | number | undefined>): HttpParams {
  let params = new HttpParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined) {
      params = params.set(key, String(value));
    }
  }
  return params;
}
