import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { libraryListQuerySchema, type LibraryListQuery } from '@knowhub/contracts';
import { type I18nLocale } from '@knowhub/i18n';
import { map, Observable } from 'rxjs';

import { KNOWHUB_API_BASE_URL } from '../auth/knowhub-api-url';
import { buildQueryParams } from './build-query-params';
import {
  parseLibraryDetailResponse,
  parseLibraryListResponse,
  type LibraryDetailResponse,
  type LibraryListResponse,
} from './library.schemas';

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
}
