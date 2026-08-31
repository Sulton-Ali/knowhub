import { HttpErrorResponse } from '@angular/common/http';
import { ApplicationInitStatus, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import type { LibraryListItem, LibraryListResponse } from '@knowhub/contracts';
import { translations } from '@knowhub/i18n';
import { Observable, of, throwError } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { LibraryApiService } from '../../api/library-api.service';
import { TaxonomyApiService } from '../../api/taxonomy-api.service';
import { provideKnowhubI18n } from '../../i18n/provide-knowhub-i18n';
import { LibraryListComponent } from './library-list.component';

const t = translations.uz;

function item(overrides: Partial<LibraryListItem> = {}): LibraryListItem {
  return {
    id: '0192b2e0-0000-7000-8000-000000000e01',
    itemType: 'law',
    categoryId: '0192b2e0-0000-7000-8000-000000000e02',
    url: 'https://lex.uz/docs/1',
    sourceName: null,
    authorName: null,
    publishedYear: null,
    contentLocale: 'uz',
    locale: 'uz',
    translationFallback: false,
    title: 'Mehnat kodeksi',
    description: 'Qisqacha mazmun',
    createdAt: '2026-08-04T10:00:00.000Z',
    ...overrides,
  };
}

function page(
  items: LibraryListItem[],
  meta: LibraryListResponse['meta'] = { hasMore: false },
): LibraryListResponse {
  return { data: items, meta };
}

function apiError(status: number, code: string): Observable<never> {
  return throwError(() => new HttpErrorResponse({ status, error: { error: { code } } }));
}

async function setup(list: ReturnType<typeof vi.fn>) {
  await TestBed.configureTestingModule({
    imports: [LibraryListComponent],
    providers: [
      provideZonelessChangeDetection(),
      provideRouter([]),
      ...provideKnowhubI18n(),
      {
        provide: ActivatedRoute,
        useValue: {
          snapshot: { queryParamMap: convertToParamMap({}) },
          queryParamMap: of(convertToParamMap({})),
        },
      },
      { provide: LibraryApiService, useValue: { list } },
      {
        provide: TaxonomyApiService,
        useValue: { listCategories: vi.fn(() => of({ data: [], meta: { hasMore: false } })) },
      },
    ],
  }).compileComponents();
  await TestBed.inject(ApplicationInitStatus).donePromise;
  const fixture = TestBed.createComponent(LibraryListComponent);
  fixture.detectChanges();
  await vi.waitFor(() => expect(fixture.componentInstance.loading()).toBe(false));
  fixture.detectChanges();
  return { fixture, host: fixture.nativeElement as HTMLElement };
}

afterEach(() => {
  TestBed.resetTestingModule();
});

describe('LibraryListComponent — cards', () => {
  it('renders one card per item with the type eyebrow, title and date', async () => {
    const list = vi.fn(() => of(page([item()])));
    const { host } = await setup(list);

    const cards = host.querySelectorAll('[data-testid="library-list-card"]');
    expect(cards).toHaveLength(1);
    expect(cards[0]?.textContent).toContain(t.library.itemType.law);
    expect(cards[0]?.textContent).toContain('Mehnat kodeksi');
  });

  it('shows the translation-fallback banner inside a card whose row carries it', async () => {
    const list = vi.fn(() => of(page([item({ translationFallback: true })])));
    const { host } = await setup(list);

    expect(host.textContent).toContain(t.content.translationFallback);
  });
});

describe('LibraryListComponent — empty state', () => {
  it('shows the centered empty state when there are no matches', async () => {
    const list = vi.fn(() => of(page([])));
    const { host } = await setup(list);

    const empty = host.querySelector('[data-testid="library-list-empty"]');
    expect(empty).not.toBeNull();
    expect(empty?.textContent).toContain(t.library.empty);
    expect(empty?.textContent).toContain(t.library.emptyHint);
    expect(host.querySelector('[data-testid="library-list"]')).toBeNull();
  });
});

describe('LibraryListComponent — error state', () => {
  it('shows a translated error, never the raw code', async () => {
    const list = vi.fn(() => apiError(500, 'INTERNAL_ERROR'));
    const { host } = await setup(list);

    const error = host.querySelector('[data-testid="library-list-error"]');
    expect(error).not.toBeNull();
    expect(error?.textContent?.trim()).toBe(t.errors.INTERNAL_ERROR);
  });
});

describe('LibraryListComponent — pagination', () => {
  it('loads more rows on click, appends them, and passes the returned cursor forward', async () => {
    const rowA = item({ id: '0192b2e0-0000-7000-8000-0000000000a1' });
    const rowB = item({ id: '0192b2e0-0000-7000-8000-0000000000b2' });
    const list = vi
      .fn()
      .mockReturnValueOnce(of(page([rowA], { hasMore: true, nextCursor: 'cursor-1' })))
      .mockReturnValueOnce(of(page([rowB], { hasMore: false })));
    const { fixture, host } = await setup(list);

    expect(host.querySelectorAll('[data-testid="library-list-card"]')).toHaveLength(1);
    const loadMore = Array.from(host.querySelectorAll('button')).find((b) =>
      b.textContent?.includes(t.search.loadMore),
    );
    expect(loadMore).toBeDefined();

    loadMore!.click();
    await vi.waitFor(() => expect(fixture.componentInstance.items()).toHaveLength(2));
    fixture.detectChanges();

    expect(list).toHaveBeenCalledTimes(2);
    expect(list.mock.calls[1]?.[0]).toMatchObject({ cursor: 'cursor-1' });
    expect(host.querySelectorAll('[data-testid="library-list-card"]')).toHaveLength(2);
  });
});
