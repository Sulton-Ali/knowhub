import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import {
  createPathRequestSchema,
  patchPathRequestSchema,
  pathAuthoringItemSchema,
  pathItemsResponseSchema,
  putPathItemsRequestSchema,
  type CreatePathRequest,
  type PatchPathRequest,
  type PathAuthoringItem,
  type PathItemsResponse,
  type PutPathItemsRequest,
} from '@knowhub/contracts';
import { map, Observable } from 'rxjs';

import { KNOWHUB_API_BASE_URL } from '../auth/knowhub-api-url';

const AUTH_HTTP = { withCredentials: true } as const;

/**
 * `docs/05-API.md` § Learning paths — `POST /paths` · `PATCH /paths/{id}` ·
 * `PUT /paths/{id}/items`, all teacher + owner. There is no `GET` counterpart for a
 * draft/in_review/rejected path (see `../features/paths/path-builder-cache.ts`'s doc
 * comment) — every method here is a write, and every write's response is this app's only
 * way to see the path's current server state.
 */
@Injectable({ providedIn: 'root' })
export class PathsAuthoringApiService {
  private readonly http = inject(HttpClient);
  private readonly apiBase = inject(KNOWHUB_API_BASE_URL);

  create(body: CreatePathRequest): Observable<PathAuthoringItem> {
    const parsed = createPathRequestSchema.parse(body);
    return this.http
      .post<unknown>(`${this.apiBase}/v1/paths`, parsed, AUTH_HTTP)
      .pipe(map((raw) => pathAuthoringItemSchema.parse(raw)));
  }

  patch(pathId: string, body: PatchPathRequest): Observable<PathAuthoringItem> {
    const parsed = patchPathRequestSchema.parse(body);
    const url = `${this.apiBase}/v1/paths/${encodeURIComponent(pathId)}`;
    return this.http
      .patch<unknown>(url, parsed, AUTH_HTTP)
      .pipe(map((raw) => pathAuthoringItemSchema.parse(raw)));
  }

  replaceItems(pathId: string, body: PutPathItemsRequest): Observable<PathItemsResponse> {
    const parsed = putPathItemsRequestSchema.parse(body);
    const url = `${this.apiBase}/v1/paths/${encodeURIComponent(pathId)}/items`;
    return this.http
      .put<unknown>(url, parsed, AUTH_HTTP)
      .pipe(map((raw) => pathItemsResponseSchema.parse(raw)));
  }

  /** `status: 'in_review'` folded into `PATCH /paths/{id}` — paths have no separate
   * `/submit` route the way `tests` does (`patchPathRequestSchema`'s doc comment). */
  submit(pathId: string): Observable<PathAuthoringItem> {
    return this.patch(pathId, { status: 'in_review' });
  }
}
