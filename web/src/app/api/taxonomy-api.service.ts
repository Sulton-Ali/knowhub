import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { type I18nLocale } from '@knowhub/i18n';
import { map, Observable } from 'rxjs';

import { KNOWHUB_API_BASE_URL } from '../auth/knowhub-api-url';
import {
  parseCategoriesResponse,
  parseTagsResponse,
  type CategoriesResponse,
  type TagsResponse,
} from './taxonomy.schemas';

@Injectable({ providedIn: 'root' })
export class TaxonomyApiService {
  private readonly http = inject(HttpClient);
  private readonly apiBase = inject(KNOWHUB_API_BASE_URL);

  listCategories(locale: I18nLocale): Observable<CategoriesResponse> {
    const url = `${this.apiBase}/v1/categories`;
    return this.http
      .get<unknown>(url, { headers: { 'Accept-Language': locale } })
      .pipe(map((body) => parseCategoriesResponse(body)));
  }

  listTags(locale: I18nLocale): Observable<TagsResponse> {
    const url = `${this.apiBase}/v1/tags`;
    return this.http
      .get<unknown>(url, { headers: { 'Accept-Language': locale } })
      .pipe(map((body) => parseTagsResponse(body)));
  }
}
