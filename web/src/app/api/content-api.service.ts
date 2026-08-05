import { HttpClient, HttpParams } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import {
  contentDetailResponseSchema,
  contentListQuerySchema,
  contentListResponseSchema,
  type ContentDetailResponse,
  type ContentListQuery,
  type ContentListResponse,
} from '@knowhub/contracts';
import { type I18nLocale } from '@knowhub/i18n';
import { map, Observable } from 'rxjs';

import { KNOWHUB_API_BASE_URL } from '../auth/knowhub-api-url';

@Injectable({ providedIn: 'root' })
export class ContentApiService {
  private readonly http = inject(HttpClient);
  private readonly apiBase = inject(KNOWHUB_API_BASE_URL);

  getBySlug(slug: string, locale: I18nLocale): Observable<ContentDetailResponse> {
    const url = `${this.apiBase}/v1/content/${encodeURIComponent(slug)}`;
    return this.http
      .get<unknown>(url, { headers: { 'Accept-Language': locale } })
      .pipe(map((body) => contentDetailResponseSchema.parse(body)));
  }

  list(query: ContentListQuery, locale: I18nLocale): Observable<ContentListResponse> {
    const parsed = contentListQuerySchema.parse(query);
    let params = new HttpParams();
    for (const [key, value] of Object.entries(parsed)) {
      if (value !== undefined) {
        params = params.set(key, String(value));
      }
    }
    const url = `${this.apiBase}/v1/content`;
    return this.http
      .get<unknown>(url, { params, headers: { 'Accept-Language': locale } })
      .pipe(map((body) => contentListResponseSchema.parse(body)));
  }
}
