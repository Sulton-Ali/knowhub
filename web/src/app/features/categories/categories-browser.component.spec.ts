import { HttpErrorResponse } from '@angular/common/http';
import { ApplicationInitStatus, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import type { CategoriesResponse, CategoryTreeNode } from '@knowhub/contracts';
import { translations } from '@knowhub/i18n';
import { Observable, of, throwError } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { TaxonomyApiService } from '../../api/taxonomy-api.service';
import { provideKnowhubI18n } from '../../i18n/provide-knowhub-i18n';
import { CategoriesBrowserComponent } from './categories-browser.component';

const t = translations.uz;

function node(overrides: Partial<CategoryTreeNode> = {}): CategoryTreeNode {
  return {
    id: '0192b2e0-0000-7000-8000-000000000f01',
    slug: 'law',
    depth: 0,
    sortOrder: 0,
    icon: null,
    isActive: true,
    name: 'Huquq',
    description: null,
    children: [],
    ...overrides,
  };
}

function apiError(status: number, code: string): Observable<never> {
  return throwError(() => new HttpErrorResponse({ status, error: { error: { code } } }));
}

async function setup(listCategories: ReturnType<typeof vi.fn>) {
  await TestBed.configureTestingModule({
    imports: [CategoriesBrowserComponent],
    providers: [
      provideZonelessChangeDetection(),
      provideRouter([]),
      ...provideKnowhubI18n(),
      {
        provide: ActivatedRoute,
        useValue: { queryParamMap: of(convertToParamMap({})) },
      },
      { provide: TaxonomyApiService, useValue: { listCategories } },
    ],
  }).compileComponents();
  await TestBed.inject(ApplicationInitStatus).donePromise;
  const fixture = TestBed.createComponent(CategoriesBrowserComponent);
  fixture.detectChanges();
  await vi.waitFor(() => expect(fixture.componentInstance.loading()).toBe(false));
  fixture.detectChanges();
  return { fixture, host: fixture.nativeElement as HTMLElement };
}

afterEach(() => {
  TestBed.resetTestingModule();
});

describe('CategoriesBrowserComponent — the tree', () => {
  it('renders active root categories', async () => {
    const response: CategoriesResponse = { data: [node()], meta: { hasMore: false } };
    const listCategories = vi.fn(() => of(response));
    const { host } = await setup(listCategories);

    const list = host.querySelector('[data-testid="categories-browser-list"]');
    expect(list).not.toBeNull();
    expect(list?.textContent).toContain('Huquq');
  });

  it('excludes inactive root categories', async () => {
    const response: CategoriesResponse = {
      data: [node({ isActive: false, name: 'Yashirin' })],
      meta: { hasMore: false },
    };
    const listCategories = vi.fn(() => of(response));
    const { host } = await setup(listCategories);

    expect(host.querySelector('[data-testid="categories-browser-empty"]')).not.toBeNull();
    expect(host.textContent).not.toContain('Yashirin');
  });
});

describe('CategoriesBrowserComponent — empty state', () => {
  it('shows the centered empty state when there are no categories', async () => {
    const listCategories = vi.fn(() => of({ data: [], meta: { hasMore: false } }));
    const { host } = await setup(listCategories);

    const empty = host.querySelector('[data-testid="categories-browser-empty"]');
    expect(empty).not.toBeNull();
    expect(empty?.textContent).toContain(t.categories.empty);
    expect(empty?.textContent).toContain(t.categories.emptyHint);
  });
});

describe('CategoriesBrowserComponent — error state', () => {
  it('shows a translated error, never the raw code', async () => {
    const listCategories = vi.fn(() => apiError(500, 'INTERNAL_ERROR'));
    const { host } = await setup(listCategories);

    const error = host.querySelector('[data-testid="categories-browser-error"]');
    expect(error).not.toBeNull();
    expect(error?.textContent?.trim()).toBe(t.errors.INTERNAL_ERROR);
  });
});
