import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { CategoryTreeNode, Tag } from '@knowhub/contracts';
import { beforeEach, describe, expect, it } from 'vitest';

import { KNOWHUB_API_BASE_URL } from '../auth/knowhub-api-url';
import { TaxonomyApiService } from './taxonomy-api.service';

const CATEGORY: CategoryTreeNode = {
  id: '0192b2e0-0000-7000-8000-0000000000c1',
  slug: 'science',
  depth: 0,
  sortOrder: 0,
  icon: null,
  isActive: true,
  name: 'Science',
  description: null,
  children: [],
};

const TAG: Tag = {
  id: '0192b2e0-0000-7000-8000-0000000000c2',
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

  it('fetches the category tree for one locale via Accept-Language', async () => {
    const promise = new Promise((resolve) => service.getCategoryTree('ru').subscribe(resolve));

    const req = httpMock.expectOne('https://api.test/v1/categories');
    expect(req.request.method).toBe('GET');
    expect(req.request.withCredentials).toBe(true);
    expect(req.request.headers.get('Accept-Language')).toBe('ru');
    req.flush({ data: [CATEGORY], meta: { hasMore: false } });

    await expect(promise).resolves.toEqual([CATEGORY]);
    httpMock.verify();
  });

  it('fans getCategoryTreeAllLocales out over uz/ru/en and keys the result by locale', async () => {
    const promise = new Promise((resolve) =>
      service.getCategoryTreeAllLocales().subscribe(resolve),
    );

    for (const locale of ['uz', 'ru', 'en'] as const) {
      const req = httpMock.expectOne(
        (r) =>
          r.url === 'https://api.test/v1/categories' && r.headers.get('Accept-Language') === locale,
      );
      req.flush({ data: [{ ...CATEGORY, name: `Science (${locale})` }], meta: { hasMore: false } });
    }

    const result = await promise;
    expect(result).toEqual({
      uz: [{ ...CATEGORY, name: 'Science (uz)' }],
      ru: [{ ...CATEGORY, name: 'Science (ru)' }],
      en: [{ ...CATEGORY, name: 'Science (en)' }],
    });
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
    req.flush(CATEGORY);

    await expect(promise).resolves.toEqual(CATEGORY);
    httpMock.verify();
  });

  it('patches a category against PATCH /admin/categories/{id}', async () => {
    const promise = new Promise((resolve) =>
      service.patchCategory(CATEGORY.id, { isActive: false }, 'en').subscribe(resolve),
    );

    const req = httpMock.expectOne(`https://api.test/v1/admin/categories/${CATEGORY.id}`);
    expect(req.request.method).toBe('PATCH');
    expect(req.request.body).toEqual({ isActive: false });
    req.flush({ ...CATEGORY, isActive: false });

    await expect(promise).resolves.toMatchObject({ isActive: false });
    httpMock.verify();
  });

  it('deletes a category against DELETE /admin/categories/{id}', async () => {
    const promise = new Promise((resolve) =>
      service.deleteCategory(CATEGORY.id).subscribe(resolve),
    );

    const req = httpMock.expectOne(`https://api.test/v1/admin/categories/${CATEGORY.id}`);
    expect(req.request.method).toBe('DELETE');
    req.flush(null, { status: 204, statusText: 'No Content' });

    await promise;
    httpMock.verify();
  });

  it('fetches tags for one locale via Accept-Language', async () => {
    const promise = new Promise((resolve) => service.getTags('ru').subscribe(resolve));

    const req = httpMock.expectOne('https://api.test/v1/tags');
    expect(req.request.headers.get('Accept-Language')).toBe('ru');
    req.flush({ data: [TAG], meta: { hasMore: false } });

    await expect(promise).resolves.toEqual([TAG]);
    httpMock.verify();
  });

  it('fans getTagsAllLocales out over uz/ru/en', async () => {
    const promise = new Promise((resolve) => service.getTagsAllLocales().subscribe(resolve));

    for (const locale of ['uz', 'ru', 'en'] as const) {
      const req = httpMock.expectOne(
        (r) => r.url === 'https://api.test/v1/tags' && r.headers.get('Accept-Language') === locale,
      );
      req.flush({ data: [TAG], meta: { hasMore: false } });
    }

    const result = await promise;
    expect(result).toEqual({ uz: [TAG], ru: [TAG], en: [TAG] });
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
      service.patchTag(TAG.id, { slug: 'physics-2' }, 'en').subscribe(resolve),
    );

    const req = httpMock.expectOne(`https://api.test/v1/admin/tags/${TAG.id}`);
    expect(req.request.method).toBe('PATCH');
    expect(req.request.body).toEqual({ slug: 'physics-2' });
    req.flush({ ...TAG, slug: 'physics-2' });

    await expect(promise).resolves.toMatchObject({ slug: 'physics-2' });
    httpMock.verify();
  });

  it('deletes a tag against DELETE /admin/tags/{id}', async () => {
    const promise = new Promise((resolve) => service.deleteTag(TAG.id).subscribe(resolve));

    const req = httpMock.expectOne(`https://api.test/v1/admin/tags/${TAG.id}`);
    expect(req.request.method).toBe('DELETE');
    req.flush(null, { status: 204, statusText: 'No Content' });

    await promise;
    httpMock.verify();
  });
});
