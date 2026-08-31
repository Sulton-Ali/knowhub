import { HttpErrorResponse } from '@angular/common/http';
import { ApplicationInitStatus, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import type { ContentListItem, ContentListResponse } from '@knowhub/contracts';
import { translations } from '@knowhub/i18n';
import { Observable, of, throwError } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ContentApiService } from '../../api/content-api.service';
import { provideKnowhubI18n } from '../../i18n/provide-knowhub-i18n';
import { ContentListComponent } from './content-list.component';

const t = translations.uz;

function item(overrides: Partial<ContentListItem> = {}): ContentListItem {
  return {
    id: '0192b2e0-0000-7000-8000-000000000c01',
    type: 'post',
    categoryId: '0192b2e0-0000-7000-8000-000000000c02',
    authorId: '0192b2e0-0000-7000-8000-000000000c03',
    coverMediaId: null,
    accessLevel: 'public',
    originalLocale: 'uz',
    locale: 'uz',
    translationFallback: false,
    title: 'Konstitutsiyaviy huquq asoslari',
    slug: 'konstitutsiyaviy-huquq-asoslari',
    summary: 'Qisqacha tavsif',
    readingTimeMinutes: 5,
    viewCount: 10,
    publishedAt: '2026-08-04T10:00:00.000Z',
    ...overrides,
  };
}

function page(items: ContentListItem[]): ContentListResponse {
  return { data: items, meta: { hasMore: false } };
}

function apiError(status: number, code: string): Observable<never> {
  return throwError(() => new HttpErrorResponse({ status, error: { error: { code } } }));
}

async function setup(list: ReturnType<typeof vi.fn>) {
  await TestBed.configureTestingModule({
    imports: [ContentListComponent],
    providers: [
      provideZonelessChangeDetection(),
      provideRouter([]),
      ...provideKnowhubI18n(),
      {
        provide: ActivatedRoute,
        useValue: { queryParamMap: of(convertToParamMap({})) },
      },
      { provide: ContentApiService, useValue: { list } },
    ],
  }).compileComponents();
  await TestBed.inject(ApplicationInitStatus).donePromise;
  const fixture = TestBed.createComponent(ContentListComponent);
  fixture.detectChanges();
  await vi.waitFor(() => expect(fixture.componentInstance.loading()).toBe(false));
  fixture.detectChanges();
  return { fixture, host: fixture.nativeElement as HTMLElement };
}

afterEach(() => {
  TestBed.resetTestingModule();
});

describe('ContentListComponent — cards', () => {
  it('renders one card per item with the type eyebrow, title and date', async () => {
    const list = vi.fn(() => of(page([item()])));
    const { host } = await setup(list);

    const cards = host.querySelectorAll('[data-testid="content-list-card"]');
    expect(cards).toHaveLength(1);
    expect(cards[0]?.textContent).toContain(t.content.typePost);
    expect(cards[0]?.textContent).toContain('Konstitutsiyaviy huquq asoslari');
  });

  it('shows the translation-fallback banner inside a card whose row carries it', async () => {
    const list = vi.fn(() => of(page([item({ translationFallback: true })])));
    const { host } = await setup(list);

    expect(host.textContent).toContain(t.content.translationFallback);
  });
});

describe('ContentListComponent — empty state', () => {
  it('shows the centered empty state when there is no content', async () => {
    const list = vi.fn(() => of(page([])));
    const { host } = await setup(list);

    const empty = host.querySelector('[data-testid="content-list-empty"]');
    expect(empty).not.toBeNull();
    expect(empty?.textContent).toContain(t.content.feedEmpty);
    expect(empty?.textContent).toContain(t.content.feedEmptyHint);
    expect(host.querySelector('[data-testid="content-list"]')).toBeNull();
  });
});

describe('ContentListComponent — error state', () => {
  it('shows a translated error, never the raw code', async () => {
    const list = vi.fn(() => apiError(500, 'INTERNAL_ERROR'));
    const { host } = await setup(list);

    const error = host.querySelector('[data-testid="content-list-error"]');
    expect(error).not.toBeNull();
    expect(error?.textContent?.trim()).toBe(t.errors.INTERNAL_ERROR);
  });
});
