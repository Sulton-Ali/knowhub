import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import {
  libraryListQuerySchema,
  libraryMineQuerySchema,
  type LibraryListQuery,
  type LibraryMineQuery,
} from '@knowhub/contracts';
import { type I18nLocale } from '@knowhub/i18n';
import { map, Observable } from 'rxjs';

import { KNOWHUB_API_BASE_URL } from '../auth/knowhub-api-url';
import { buildQueryParams } from './build-query-params';
import {
  parseLibraryDetailResponse,
  parseLibraryListResponse,
  parseLibraryMineResponse,
  type LibraryDetailResponse,
  type LibraryListResponse,
  type LibraryMineResponse,
} from './library.schemas';

const AUTH_HTTP = { withCredentials: true } as const;

@Injectable({ providedIn: 'root' })
export class LibraryApiService {
  private readonly http = inject(HttpClient);
  private readonly apiBase = inject(KNOWHUB_API_BASE_URL);

  list(query: LibraryListQuery, locale: I18nLocale): Observable<LibraryListResponse> {
    const parsed = libraryListQuerySchema.parse(query);
    const params = buildQueryParams(parsed);
    const url = `${this.apiBase}/v1/library`;
    return this.http
      .get<unknown>(url, { params, headers: { 'Accept-Language': locale } })
      .pipe(map((body) => parseLibraryListResponse(body)));
  }

  getById(id: string, locale: I18nLocale): Observable<LibraryDetailResponse> {
    const url = `${this.apiBase}/v1/library/${encodeURIComponent(id)}`;
    return this.http
      .get<unknown>(url, { headers: { 'Accept-Language': locale } })
      .pipe(map((body) => parseLibraryDetailResponse(body)));
  }

  /** `GET /library/mine` — the caller's own submissions, every status (teacher, auth). */
  listMine(query: LibraryMineQuery = {}): Observable<LibraryMineResponse> {
    const parsed = libraryMineQuerySchema.parse(query);
    const params = buildQueryParams(parsed);
    const url = `${this.apiBase}/v1/library/mine`;
    return this.http
      .get<unknown>(url, { ...AUTH_HTTP, params })
      .pipe(map((body) => parseLibraryMineResponse(body)));
  }
}
