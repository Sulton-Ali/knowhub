import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { AdminCategoryRow, AdminTagRow, CategoryTreeNode, Tag } from '@knowhub/contracts';
import { beforeEach, describe, expect, it } from 'vitest';

import { KNOWHUB_API_BASE_URL } from '../auth/knowhub-api-url';
import { TaxonomyApiService } from './taxonomy-api.service';

const ADMIN_CATEGORY: AdminCategoryRow = {
  id: '0192b2e0-0000-7000-8000-0000000000c1',
  parentId: null,
  slug: 'science',
  depth: 0,
  sortOrder: 0,
  icon: null,
  isActive: true,
  // Deliberately missing `ru` — this is the shape the "no fallback" fix depends on:
  // a locale with no DB row is simply absent, not resolved to another locale's text.
  translations: {
    uz: { name: 'Fan', description: null },
    en: { name: 'Science', description: null },
  },
};

const CATEGORY_TREE_NODE: CategoryTreeNode = {
  id: ADMIN_CATEGORY.id,
  slug: 'science',
  depth: 0,
  sortOrder: 0,
  icon: null,
  isActive: true,
  name: 'Science',
  description: null,
  children: [],
};

const ADMIN_TAG: AdminTagRow = {
  id: '0192b2e0-0000-7000-8000-0000000000c2',
  slug: 'physics',
  usageCount: 3,
  translations: { en: { name: 'Physics' } },
};

const TAG: Tag = {
  id: ADMIN_TAG.id,
  slug: 'physics',
  usageCount: 3,
  name: 'Physics',
};

describe('TaxonomyApiService', () => {
  let service: TaxonomyApiService;
  let httpMock: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: KNOWHUB_API_BASE_URL, useValue: 'https://api.test' },
      ],
    });
    service = TestBed.inject(TaxonomyApiService);
    httpMock = TestBed.inject(HttpTestingController);
  });

  it('fetches GET /admin/categories once, no Accept-Language, and preserves a partial translations map', async () => {
    const promise = new Promise((resolve) => service.getAdminCategories().subscribe(resolve));

    const req = httpMock.expectOne('https://api.test/v1/admin/categories');
    expect(req.request.method).toBe('GET');
    expect(req.request.withCredentials).toBe(true);
    expect(req.request.headers.has('Accept-Language')).toBe(false);
    req.flush({ data: [ADMIN_CATEGORY], meta: { hasMore: false } });

    const result = await promise;
    expect(result).toEqual([ADMIN_CATEGORY]);
    expect((result as AdminCategoryRow[])[0]?.translations.ru).toBeUndefined();
    httpMock.verify();
  });

  it('creates a category against POST /admin/categories with the parsed body and locale header', async () => {
    const promise = new Promise((resolve) =>
      service
        .createCategory({ slug: 'science', translations: { uz: { name: 'Fan' } } }, 'uz')
        .subscribe(resolve),
    );

    const req = httpMock.expectOne('https://api.test/v1/admin/categories');
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({ slug: 'science', translations: { uz: { name: 'Fan' } } });
    expect(req.request.headers.get('Accept-Language')).toBe('uz');
    req.flush(CATEGORY_TREE_NODE);

    await expect(promise).resolves.toEqual(CATEGORY_TREE_NODE);
    httpMock.verify();
  });

  it('patches a category against PATCH /admin/categories/{id}', async () => {
    const promise = new Promise((resolve) =>
      service.patchCategory(ADMIN_CATEGORY.id, { isActive: false }, 'en').subscribe(resolve),
    );

    const req = httpMock.expectOne(`https://api.test/v1/admin/categories/${ADMIN_CATEGORY.id}`);
    expect(req.request.method).toBe('PATCH');
    expect(req.request.body).toEqual({ isActive: false });
    req.flush({ ...CATEGORY_TREE_NODE, isActive: false });

    await expect(promise).resolves.toMatchObject({ isActive: false });
    httpMock.verify();
  });

  it('deletes a category against DELETE /admin/categories/{id}', async () => {
    const promise = new Promise((resolve) =>
      service.deleteCategory(ADMIN_CATEGORY.id).subscribe(resolve),
    );

    const req = httpMock.expectOne(`https://api.test/v1/admin/categories/${ADMIN_CATEGORY.id}`);
    expect(req.request.method).toBe('DELETE');
    req.flush(null, { status: 204, statusText: 'No Content' });

    await promise;
    httpMock.verify();
  });

  it('fetches GET /admin/tags once, no Accept-Language, and preserves a partial translations map', async () => {
    const promise = new Promise((resolve) => service.getAdminTags().subscribe(resolve));

    const req = httpMock.expectOne('https://api.test/v1/admin/tags');
    expect(req.request.method).toBe('GET');
    expect(req.request.withCredentials).toBe(true);
    expect(req.request.headers.has('Accept-Language')).toBe(false);
    req.flush({ data: [ADMIN_TAG], meta: { hasMore: false } });

    const result = await promise;
    expect(result).toEqual([ADMIN_TAG]);
    expect((result as AdminTagRow[])[0]?.translations.uz).toBeUndefined();
    httpMock.verify();
  });

  it('creates a tag against POST /admin/tags', async () => {
    const promise = new Promise((resolve) =>
      service
        .createTag({ slug: 'physics', translations: { en: { name: 'Physics' } } }, 'en')
        .subscribe(resolve),
    );

    const req = httpMock.expectOne('https://api.test/v1/admin/tags');
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({
      slug: 'physics',
      translations: { en: { name: 'Physics' } },
    });
    req.flush(TAG);

    await expect(promise).resolves.toEqual(TAG);
    httpMock.verify();
  });

  it('patches a tag against PATCH /admin/tags/{id}', async () => {
    const promise = new Promise((resolve) =>
      service.patchTag(ADMIN_TAG.id, { slug: 'physics-2' }, 'en').subscribe(resolve),
    );

    const req = httpMock.expectOne(`https://api.test/v1/admin/tags/${ADMIN_TAG.id}`);
    expect(req.request.method).toBe('PATCH');
    expect(req.request.body).toEqual({ slug: 'physics-2' });
    req.flush({ ...TAG, slug: 'physics-2' });

    await expect(promise).resolves.toMatchObject({ slug: 'physics-2' });
    httpMock.verify();
  });

  it('deletes a tag against DELETE /admin/tags/{id}', async () => {
    const promise = new Promise((resolve) => service.deleteTag(ADMIN_TAG.id).subscribe(resolve));

    const req = httpMock.expectOne(`https://api.test/v1/admin/tags/${ADMIN_TAG.id}`);
    expect(req.request.method).toBe('DELETE');
    req.flush(null, { status: 204, statusText: 'No Content' });

    await promise;
    httpMock.verify();
  });
});
