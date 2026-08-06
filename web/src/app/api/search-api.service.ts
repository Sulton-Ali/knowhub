import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { searchQuerySchema, type SearchQuery } from '@knowhub/contracts';
import { type I18nLocale } from '@knowhub/i18n';
import { map, Observable } from 'rxjs';

import { KNOWHUB_API_BASE_URL } from '../auth/knowhub-api-url';
import { buildQueryParams } from './build-query-params';
import { parseSearchResponse, type SearchResponse } from './search.schemas';

@Injectable({ providedIn: 'root' })
export class SearchApiService {
  private readonly http = inject(HttpClient);
  private readonly apiBase = inject(KNOWHUB_API_BASE_URL);

  search(query: SearchQuery, locale: I18nLocale): Observable<SearchResponse> {
    const parsed = searchQuerySchema.parse(query);
    const params = buildQueryParams(parsed);
    const url = `${this.apiBase}/v1/search`;
    return this.http
      .get<unknown>(url, { params, headers: { 'Accept-Language': locale } })
      .pipe(map((body) => parseSearchResponse(body)));
  }
}
