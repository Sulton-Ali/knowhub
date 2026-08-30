import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import {
  createPathRequestSchema,
  patchPathRequestSchema,
  pathAuthoringItemSchema,
  pathItemsResponseSchema,
  pathMineQuerySchema,
  pathMineResponseSchema,
  putPathItemsRequestSchema,
  type CreatePathRequest,
  type PatchPathRequest,
  type PathAuthoringItem,
  type PathItemsResponse,
  type PathMineQuery,
  type PathMineResponse,
  type PutPathItemsRequest,
} from '@knowhub/contracts';
import { map, Observable } from 'rxjs';

import { KNOWHUB_API_BASE_URL } from '../auth/knowhub-api-url';
import { buildQueryParams } from './build-query-params';

const AUTH_HTTP = { withCredentials: true } as const;

/**
 * `docs/05-API.md` § Learning paths — `POST /paths` · `PATCH /paths/{id}` ·
 * `PUT /paths/{id}/items` · `GET /paths/mine`, all teacher (+ owner for the writes).
 * `GET /paths/mine` (P7-T21b) is this app's only read for a draft/in_review/rejected
 * path — `GET /paths`/`GET /paths/{slug}` stay published-only.
 */
@Injectable({ providedIn: 'root' })
export class PathsAuthoringApiService {
  private readonly http = inject(HttpClient);
  private readonly apiBase = inject(KNOWHUB_API_BASE_URL);

  listMine(query: PathMineQuery = {}): Observable<PathMineResponse> {
    const parsed = pathMineQuerySchema.parse(query);
    const params = buildQueryParams(parsed);
    return this.http
      .get<unknown>(`${this.apiBase}/v1/paths/mine`, { ...AUTH_HTTP, params })
      .pipe(map((raw) => pathMineResponseSchema.parse(raw)));
  }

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
