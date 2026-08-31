import { HttpErrorResponse } from '@angular/common/http';
import { ApplicationInitStatus, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import type { SearchResponse, SearchResult } from '@knowhub/contracts';
import { translations } from '@knowhub/i18n';
import { Observable, of, throwError } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { SearchApiService } from '../../api/search-api.service';
import { TaxonomyApiService } from '../../api/taxonomy-api.service';
import { provideKnowhubI18n } from '../../i18n/provide-knowhub-i18n';
import { SearchComponent } from './search.component';

const t = translations.uz;

function contentResult(overrides: Partial<SearchResult> = {}): SearchResult {
  return {
    kind: 'content',
    id: '0192b2e0-0000-7000-8000-000000000d01',
    type: 'post',
    title: 'Konstitutsiyaviy huquq',
    summary: 'Qisqacha tavsif',
    slug: 'konstitutsiyaviy-huquq',
    locale: 'uz',
    highlight: undefined,
    ...overrides,
  } as SearchResult;
}

function page(data: SearchResult[], meta: Partial<SearchResponse['meta']> = {}): SearchResponse {
  return {
    data,
    meta: { hasMore: false, totalHits: data.length, degraded: false, ...meta },
  };
}

function apiError(status: number, code: string): Observable<never> {
  return throwError(() => new HttpErrorResponse({ status, error: { error: { code } } }));
}

const emptyCategories = { data: [], meta: { hasMore: false } };
const emptyTags = { data: [], meta: { hasMore: false } };

async function setup(
  search: ReturnType<typeof vi.fn>,
  params: Record<string, string> = { q: 'huquq' },
) {
  await TestBed.configureTestingModule({
    imports: [SearchComponent],
    providers: [
      provideZonelessChangeDetection(),
      provideRouter([]),
      ...provideKnowhubI18n(),
      {
        provide: ActivatedRoute,
        useValue: {
          snapshot: { queryParamMap: convertToParamMap(params) },
          queryParamMap: of(convertToParamMap(params)),
        },
      },
      { provide: SearchApiService, useValue: { search } },
      {
        provide: TaxonomyApiService,
        useValue: {
          listCategories: vi.fn(() => of(emptyCategories)),
          listTags: vi.fn(() => of(emptyTags)),
        },
      },
    ],
  }).compileComponents();
  await TestBed.inject(ApplicationInitStatus).donePromise;
  const fixture = TestBed.createComponent(SearchComponent);
  fixture.detectChanges();
  await vi.waitFor(() => expect(fixture.componentInstance.loading()).toBe(false));
  fixture.detectChanges();
  return { fixture, host: fixture.nativeElement as HTMLElement };
}

afterEach(() => {
  TestBed.resetTestingModule();
});

describe('SearchComponent — prompt state', () => {
  it('shows the prompt when no query has been submitted yet', async () => {
    const search = vi.fn(() => of(page([])));
    const { host } = await setup(search, {});

    expect(host.textContent).toContain(t.search.prompt);
    expect(search).not.toHaveBeenCalled();
  });
});

describe('SearchComponent — results', () => {
  it('renders a result row for a submitted query', async () => {
    const search = vi.fn(() => of(page([contentResult()])));
    const { host } = await setup(search);

    const results = host.querySelector('[data-testid="search-results"]');
    expect(results).not.toBeNull();
    expect(results?.textContent).toContain('Konstitutsiyaviy huquq');
  });

  it('shows the empty state when nothing matches', async () => {
    const search = vi.fn(() => of(page([])));
    const { host } = await setup(search);

    const empty = host.querySelector('[data-testid="search-empty"]');
    expect(empty).not.toBeNull();
    expect(empty?.textContent).toContain(t.search.empty);
    expect(empty?.textContent).toContain(t.search.emptyHint);
  });

  it('shows a translated error, never the raw code', async () => {
    const search = vi.fn(() => apiError(500, 'INTERNAL_ERROR'));
    const { host } = await setup(search);

    const error = host.querySelector('[data-testid="search-error"]');
    expect(error).not.toBeNull();
    expect(error?.textContent?.trim()).toBe(t.errors.INTERNAL_ERROR);
  });
});

describe('SearchComponent — degraded mode', () => {
  it('shows the degraded banner and falls back to plain titles, no highlight markup', async () => {
    const search = vi.fn(() =>
      of(page([contentResult({ highlight: '<mark>x</mark>' })], { degraded: true })),
    );
    const { host } = await setup(search);

    expect(host.textContent).toContain(t.search.degradedBanner);
    expect(host.querySelector('mark')).toBeNull();
  });

  it('does not show the degraded banner for a healthy response', async () => {
    const search = vi.fn(() => of(page([contentResult()], { degraded: false })));
    const { host } = await setup(search);

    expect(host.textContent).not.toContain(t.search.degradedBanner);
  });
});

describe('SearchComponent — pagination', () => {
  it('loads more results on click, appends them, and passes the returned cursor forward', async () => {
    const rowA = contentResult({ id: '0192b2e0-0000-7000-8000-0000000000a1' });
    const rowB = contentResult({ id: '0192b2e0-0000-7000-8000-0000000000b2', title: 'Ikkinchi' });
    const search = vi
      .fn()
      .mockReturnValueOnce(of(page([rowA], { hasMore: true, nextCursor: 'cursor-1' })))
      .mockReturnValueOnce(of(page([rowB], { hasMore: false })));
    const { fixture, host } = await setup(search);

    expect(fixture.componentInstance.results()).toHaveLength(1);
    const loadMore = Array.from(host.querySelectorAll('button')).find((b) =>
      b.textContent?.includes(t.search.loadMore),
    );
    expect(loadMore).toBeDefined();

    loadMore!.click();
    await vi.waitFor(() => expect(fixture.componentInstance.results()).toHaveLength(2));

    expect(search).toHaveBeenCalledTimes(2);
    expect(search.mock.calls[1]?.[0]).toMatchObject({ cursor: 'cursor-1' });
  });
});
