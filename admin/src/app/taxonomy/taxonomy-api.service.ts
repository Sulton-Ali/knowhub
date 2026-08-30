import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import {
  categoriesResponseSchema,
  categoryTreeNodeSchema,
  createCategoryRequestSchema,
  createTagRequestSchema,
  LOCALE_CODES,
  patchCategoryRequestSchema,
  patchTagRequestSchema,
  tagSchema,
  tagsResponseSchema,
  type CategoryTreeNode,
  type CreateCategoryRequest,
  type CreateTagRequest,
  type LocaleCode,
  type PatchCategoryRequest,
  type PatchTagRequest,
  type Tag,
} from '@knowhub/contracts';
import { forkJoin, map, Observable } from 'rxjs';

import { KNOWHUB_API_BASE_URL } from '../auth/knowhub-api-url';

const AUTH_HTTP = { withCredentials: true } as const;

/**
 * `GET /categories`, `GET /tags` (public reads — the only list path; there is no
 * `GET /admin/categories`/`GET /admin/tags`, see this task's final report) and
 * `POST`/`PATCH`/`DELETE /admin/{categories,tags}` (docs/05-API.md § Content — public
 * reads, § Moderation (admin panel); `packages/contracts/src/taxonomy.ts`).
 *
 * A public read resolves `name`/`description` to ONE locale via `Accept-Language`
 * (`taxonomy.ts`'s own header comment). To prefill an edit form with all three locales'
 * translations at once, `getCategoryTreeAllLocales`/`getTagsAllLocales` fan the same read
 * out over `LOCALE_CODES` in parallel and key the result by locale — there is no
 * dedicated "all locales" read endpoint to call instead.
 */
@Injectable({ providedIn: 'root' })
export class TaxonomyApiService {
  private readonly http = inject(HttpClient);
  private readonly apiBase = inject(KNOWHUB_API_BASE_URL);

  getCategoryTree(locale: LocaleCode): Observable<CategoryTreeNode[]> {
    return this.http
      .get<unknown>(`${this.apiBase}/v1/categories`, {
        ...AUTH_HTTP,
        headers: { 'Accept-Language': locale },
      })
      .pipe(map((raw) => categoriesResponseSchema.parse(raw).data));
  }

  getCategoryTreeAllLocales(): Observable<Record<LocaleCode, CategoryTreeNode[]>> {
    const calls = Object.fromEntries(
      LOCALE_CODES.map((locale) => [locale, this.getCategoryTree(locale)]),
    ) as Record<LocaleCode, Observable<CategoryTreeNode[]>>;
    return forkJoin(calls);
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

  getTags(locale: LocaleCode): Observable<Tag[]> {
    return this.http
      .get<unknown>(`${this.apiBase}/v1/tags`, {
        ...AUTH_HTTP,
        headers: { 'Accept-Language': locale },
      })
      .pipe(map((raw) => tagsResponseSchema.parse(raw).data));
  }

  getTagsAllLocales(): Observable<Record<LocaleCode, Tag[]>> {
    const calls = Object.fromEntries(
      LOCALE_CODES.map((locale) => [locale, this.getTags(locale)]),
    ) as Record<LocaleCode, Observable<Tag[]>>;
    return forkJoin(calls);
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
