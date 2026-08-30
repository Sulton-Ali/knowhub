import { HttpClient, HttpParams } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import {
  adminBadgesResponseSchema,
  badgeDefinitionSchema,
  createBadgeRequestSchema,
  patchBadgeRequestSchema,
  type AdminBadgesQuery,
  type AdminBadgesResponse,
  type BadgeDefinition,
  type CreateBadgeRequest,
  type LocaleCode,
  type PatchBadgeRequest,
} from '@knowhub/contracts';
import { map, Observable } from 'rxjs';

import { KNOWHUB_API_BASE_URL } from '../auth/knowhub-api-url';

const AUTH_HTTP = { withCredentials: true } as const;

/**
 * `GET`/`POST`/`PATCH`/`DELETE /admin/badges` (docs/05-API.md § Moderation (admin
 * panel); `packages/contracts/src/badges.ts`). Unlike categories/tags, `GET /admin/badges`
 * is a dedicated admin listing (Phase 7 T8, owner ruling 2026-08-30) and **includes
 * inactive badges** — no analogous "can't see it again after archiving" gap here.
 *
 * Every row is resolved to ONE locale via `Accept-Language`, same as the taxonomy admin
 * reads — `locale` is threaded through explicitly rather than left to the browser's
 * default so a write's response (and the list's display language) matches the admin UI's
 * OWN active language.
 */
@Injectable({ providedIn: 'root' })
export class BadgesApiService {
  private readonly http = inject(HttpClient);
  private readonly apiBase = inject(KNOWHUB_API_BASE_URL);

  getBadges(query: AdminBadgesQuery, locale: LocaleCode): Observable<AdminBadgesResponse> {
    let params = new HttpParams();
    if (query.limit !== undefined) {
      params = params.set('limit', String(query.limit));
    }
    if (query.cursor !== undefined) {
      params = params.set('cursor', query.cursor);
    }
    return this.http
      .get<unknown>(`${this.apiBase}/v1/admin/badges`, {
        ...AUTH_HTTP,
        params,
        headers: { 'Accept-Language': locale },
      })
      .pipe(map((raw) => adminBadgesResponseSchema.parse(raw)));
  }

  createBadge(body: CreateBadgeRequest, locale: LocaleCode): Observable<BadgeDefinition> {
    const parsed = createBadgeRequestSchema.parse(body);
    return this.http
      .post<unknown>(`${this.apiBase}/v1/admin/badges`, parsed, {
        ...AUTH_HTTP,
        headers: { 'Accept-Language': locale },
      })
      .pipe(map((raw) => badgeDefinitionSchema.parse(raw)));
  }

  patchBadge(id: string, body: PatchBadgeRequest, locale: LocaleCode): Observable<BadgeDefinition> {
    const parsed = patchBadgeRequestSchema.parse(body);
    const url = `${this.apiBase}/v1/admin/badges/${encodeURIComponent(id)}`;
    return this.http
      .patch<unknown>(url, parsed, { ...AUTH_HTTP, headers: { 'Accept-Language': locale } })
      .pipe(map((raw) => badgeDefinitionSchema.parse(raw)));
  }

  deleteBadge(id: string): Observable<void> {
    const url = `${this.apiBase}/v1/admin/badges/${encodeURIComponent(id)}`;
    return this.http.delete<unknown>(url, AUTH_HTTP).pipe(map(() => undefined));
  }
}
