import { HttpClient, HttpParams } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import {
  contentAuthoringDetailResponseSchema,
  createContentRequestSchema,
  patchContentRequestSchema,
  upsertTranslationRequestSchema,
  type ContentAuthoringDetailResponse,
  type CreateContentRequest,
  type PatchContentRequest,
  type UpsertTranslationRequest,
} from '@knowhub/contracts';
import { type I18nLocale } from '@knowhub/i18n';
import { map, Observable } from 'rxjs';

import { KNOWHUB_API_BASE_URL } from '../auth/knowhub-api-url';
import {
  parseContentAuthoringItem,
  parseContentMineResponse,
  type ContentAuthoringItem,
  type ContentMineQuery,
  type ContentMineResponse,
} from './content-authoring.schemas';

const AUTH_HTTP = { withCredentials: true } as const;

@Injectable({ providedIn: 'root' })
export class ContentAuthoringApiService {
  private readonly http = inject(HttpClient);
  private readonly apiBase = inject(KNOWHUB_API_BASE_URL);

  create(body: CreateContentRequest): Observable<ContentAuthoringItem> {
    const parsed = createContentRequestSchema.parse(body);
    return this.http
      .post<unknown>(`${this.apiBase}/v1/content`, parsed, AUTH_HTTP)
      .pipe(map((raw) => parseContentAuthoringItem(raw)));
  }

  getById(contentId: string): Observable<ContentAuthoringDetailResponse> {
    const url = `${this.apiBase}/v1/content/mine/${encodeURIComponent(contentId)}`;
    return this.http
      .get<unknown>(url, AUTH_HTTP)
      .pipe(map((raw) => contentAuthoringDetailResponseSchema.parse(raw)));
  }

  listMine(query: ContentMineQuery = {}): Observable<ContentMineResponse> {
    let params = new HttpParams();
    if (query.limit !== undefined) {
      params = params.set('limit', String(query.limit));
    }
    if (query.cursor !== undefined) {
      params = params.set('cursor', query.cursor);
    }
    return this.http
      .get<unknown>(`${this.apiBase}/v1/content/mine`, { ...AUTH_HTTP, params })
      .pipe(map((raw) => parseContentMineResponse(raw)));
  }

  patch(contentId: string, body: PatchContentRequest): Observable<ContentAuthoringItem> {
    const parsed = patchContentRequestSchema.parse(body);
    const url = `${this.apiBase}/v1/content/${encodeURIComponent(contentId)}`;
    return this.http
      .patch<unknown>(url, parsed, AUTH_HTTP)
      .pipe(map((raw) => parseContentAuthoringItem(raw)));
  }

  upsertTranslation(
    contentId: string,
    locale: I18nLocale,
    body: UpsertTranslationRequest,
  ): Observable<ContentAuthoringItem> {
    const parsed = upsertTranslationRequestSchema.parse(body);
    const url = `${this.apiBase}/v1/content/${encodeURIComponent(contentId)}/translations/${encodeURIComponent(locale)}`;
    return this.http
      .put<unknown>(url, parsed, AUTH_HTTP)
      .pipe(map((raw) => parseContentAuthoringItem(raw)));
  }

  submit(contentId: string): Observable<ContentAuthoringItem> {
    const url = `${this.apiBase}/v1/content/${encodeURIComponent(contentId)}/submit`;
    return this.http
      .post<unknown>(url, {}, AUTH_HTTP)
      .pipe(map((raw) => parseContentAuthoringItem(raw)));
  }
}
