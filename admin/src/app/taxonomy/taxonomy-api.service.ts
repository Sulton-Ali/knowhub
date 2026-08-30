import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import {
  adminCategoriesResponseSchema,
  adminTagsResponseSchema,
  categoryTreeNodeSchema,
  createCategoryRequestSchema,
  createTagRequestSchema,
  patchCategoryRequestSchema,
  patchTagRequestSchema,
  tagSchema,
  type AdminCategoryRow,
  type AdminTagRow,
  type CategoryTreeNode,
  type CreateCategoryRequest,
  type CreateTagRequest,
  type LocaleCode,
  type PatchCategoryRequest,
  type PatchTagRequest,
  type Tag,
} from '@knowhub/contracts';
import { map, Observable } from 'rxjs';

import { KNOWHUB_API_BASE_URL } from '../auth/knowhub-api-url';

const AUTH_HTTP = { withCredentials: true } as const;

/**
 * `GET /admin/categories`, `GET /admin/tags` (Phase 7 T12 — moderator-only, flat rows,
 * every locale's translation map) plus `POST`/`PATCH`/`DELETE /admin/{categories,tags}`
 * (docs/05-API.md § Moderation (admin panel); `packages/contracts/src/taxonomy.ts`).
 *
 * **Superseded the per-locale `Accept-Language` fan-out this service used before T12
 * shipped** (Opus review, Phase 7 T11c fix pass): fanning `GET /categories`/`GET /tags`
 * out over `uz`/`ru`/`en` resolves each call through the SAME locale-fallback logic the
 * public read uses for display — a locale with no real translation silently borrows
 * another locale's text instead of coming back empty. Treating that borrowed text as the
 * locale's own "current value" for an edit form, then saving it, writes the borrowed
 * string back under the borrowed-into locale's key — from then on `tag_translations`/
 * `category_translations` carries a fabricated row that looks exactly like a genuine
 * translation. `adminCategoryRowSchema`/`adminTagRowSchema`'s `translations` map has no
 * such fallback: a locale with no DB row is simply absent from the map, so an edit form
 * built from it can tell "no translation yet" apart from "translation says X" and never
 * resurrects a fallback as if it were real. Also fixes the categories screen's earlier
 * flagged gap (this task's original report): `GET /admin/categories` — unlike the public,
 * active-only `GET /categories` this service used for listing before — includes inactive
 * categories, so a deactivated category is no longer unreachable from this admin app.
 */
@Injectable({ providedIn: 'root' })
export class TaxonomyApiService {
  private readonly http = inject(HttpClient);
  private readonly apiBase = inject(KNOWHUB_API_BASE_URL);

  getAdminCategories(): Observable<AdminCategoryRow[]> {
    return this.http
      .get<unknown>(`${this.apiBase}/v1/admin/categories`, AUTH_HTTP)
      .pipe(map((raw) => adminCategoriesResponseSchema.parse(raw).data));
  }

  createCategory(body: CreateCategoryRequest, locale: LocaleCode): Observable<CategoryTreeNode> {
    const parsed = createCategoryRequestSchema.parse(body);
    return this.http
      .post<unknown>(`${this.apiBase}/v1/admin/categories`, parsed, {
        ...AUTH_HTTP,
        headers: { 'Accept-Language': locale },
      })
      .pipe(map((raw) => categoryTreeNodeSchema.parse(raw)));
  }

  patchCategory(
    id: string,
    body: PatchCategoryRequest,
    locale: LocaleCode,
  ): Observable<CategoryTreeNode> {
    const parsed = patchCategoryRequestSchema.parse(body);
    const url = `${this.apiBase}/v1/admin/categories/${encodeURIComponent(id)}`;
    return this.http
      .patch<unknown>(url, parsed, { ...AUTH_HTTP, headers: { 'Accept-Language': locale } })
      .pipe(map((raw) => categoryTreeNodeSchema.parse(raw)));
  }

  deleteCategory(id: string): Observable<void> {
    const url = `${this.apiBase}/v1/admin/categories/${encodeURIComponent(id)}`;
    return this.http.delete<unknown>(url, AUTH_HTTP).pipe(map(() => undefined));
  }

  getAdminTags(): Observable<AdminTagRow[]> {
    return this.http
      .get<unknown>(`${this.apiBase}/v1/admin/tags`, AUTH_HTTP)
      .pipe(map((raw) => adminTagsResponseSchema.parse(raw).data));
  }

  createTag(body: CreateTagRequest, locale: LocaleCode): Observable<Tag> {
    const parsed = createTagRequestSchema.parse(body);
    return this.http
      .post<unknown>(`${this.apiBase}/v1/admin/tags`, parsed, {
        ...AUTH_HTTP,
        headers: { 'Accept-Language': locale },
      })
      .pipe(map((raw) => tagSchema.parse(raw)));
  }

  patchTag(id: string, body: PatchTagRequest, locale: LocaleCode): Observable<Tag> {
    const parsed = patchTagRequestSchema.parse(body);
    const url = `${this.apiBase}/v1/admin/tags/${encodeURIComponent(id)}`;
    return this.http
      .patch<unknown>(url, parsed, { ...AUTH_HTTP, headers: { 'Accept-Language': locale } })
      .pipe(map((raw) => tagSchema.parse(raw)));
  }

  deleteTag(id: string): Observable<void> {
    const url = `${this.apiBase}/v1/admin/tags/${encodeURIComponent(id)}`;
    return this.http.delete<unknown>(url, AUTH_HTTP).pipe(map(() => undefined));
  }
}
