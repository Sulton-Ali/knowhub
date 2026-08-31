import { ApplicationInitStatus, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { Title } from '@angular/platform-browser';
import { TranslocoService } from '@jsverse/transloco';
import type { ContentListItem, ContentListResponse } from '@knowhub/contracts';
import { of, Subject } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';

import { ContentApiService } from '../../api/content-api.service';
import { provideKnowhubI18n } from '../../i18n/provide-knowhub-i18n';
import { HomeComponent } from './home.component';

function makeItem(overrides: Partial<ContentListItem>): ContentListItem {
  return {
    id: '0192b2e0-0000-7000-8000-000000000001',
    type: 'post',
    categoryId: '0192b2e0-0000-7000-8000-000000000002',
    authorId: '0192b2e0-0000-7000-8000-000000000003',
    coverMediaId: null,
    accessLevel: 'public',
    originalLocale: 'uz',
    locale: 'uz',
    translationFallback: false,
    title: 'Fotosintez asoslari',
    slug: 'fotosintez-asoslari',
    summary: null,
    readingTimeMinutes: 4,
    viewCount: 0,
    publishedAt: '2026-08-31T10:00:00.000Z',
    ...overrides,
  };
}

async function setup(list: ReturnType<typeof vi.fn>) {
  await TestBed.configureTestingModule({
    imports: [HomeComponent],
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
  TestBed.inject(TranslocoService).setActiveLang('en');

  const fixture = TestBed.createComponent(HomeComponent);
  fixture.detectChanges();
  await fixture.whenStable();
  fixture.detectChanges();
  return fixture;
}

describe('HomeComponent', () => {
  it('renders the hero headline and both CTAs pointing at the right routes', async () => {
    const list = vi.fn().mockReturnValue(of({ data: [], meta: { hasMore: false } }));
    const fixture = await setup(list);

    const html: HTMLElement = fixture.nativeElement;
    expect(html.querySelector('h1')?.textContent).toContain(
      'Learn from real teachers. Prove it with real certificates.',
    );
    expect(html.querySelector('a[href^="/content"]')).not.toBeNull();
    expect(html.querySelector('a[href^="/library"]')).not.toBeNull();
  });

  it('renders up to 3 "New this week" cards from the content API, linking to content detail', async () => {
    const response: ContentListResponse = {
      data: [
        makeItem({ id: 'a', slug: 'a', title: 'A', type: 'post' }),
        makeItem({ id: 'b', slug: 'b', title: 'B', type: 'video' }),
        makeItem({ id: 'c', slug: 'c', title: 'C', type: 'photo_gallery' }),
        makeItem({ id: 'd', slug: 'd', title: 'D' }),
      ],
      meta: { hasMore: false },
    };
    const list = vi.fn().mockReturnValue(of(response));
    const fixture = await setup(list);

    const html: HTMLElement = fixture.nativeElement;
    const titles = Array.from(html.querySelectorAll('h3')).map((el) => el.textContent?.trim());
    expect(titles).toEqual(['A', 'B', 'C']);
    expect(html.textContent).toContain('New this week');
    expect(html.querySelector('a[href^="/content/a"]')).not.toBeNull();
  });

  it('collapses the "New this week" band when the content list is empty', async () => {
    const list = vi.fn().mockReturnValue(of({ data: [], meta: { hasMore: false } }));
    const fixture = await setup(list);

    const html: HTMLElement = fixture.nativeElement;
    expect(html.textContent).not.toContain('New this week');
    expect(html.querySelector('h3')).toBeNull();
  });

  it('sets latestLoading true on a locale change and false once the refetch resolves', async () => {
    const firstResponse: ContentListResponse = {
      data: [makeItem({ id: 'a', slug: 'a', title: 'A' })],
      meta: { hasMore: false },
    };
    const second$ = new Subject<ContentListResponse>();
    const list = vi.fn().mockReturnValueOnce(of(firstResponse)).mockReturnValueOnce(second$);
    const fixture = await setup(list);

    expect(fixture.componentInstance.latestLoading()).toBe(false);
    expect(fixture.componentInstance.latestItems().map((i) => i.id)).toEqual(['a']);

    TestBed.inject(TranslocoService).setActiveLang('ru');

    expect(fixture.componentInstance.latestLoading()).toBe(true);
    expect(list).toHaveBeenCalledTimes(2);

    second$.next({
      data: [makeItem({ id: 'b', slug: 'b', title: 'B' })],
      meta: { hasMore: false },
    });
    second$.complete();

    expect(fixture.componentInstance.latestLoading()).toBe(false);
    expect(fixture.componentInstance.latestItems().map((i) => i.id)).toEqual(['b']);
  });

  it('applies canonical/document-title SEO for the home path', async () => {
    const list = vi.fn().mockReturnValue(of({ data: [], meta: { hasMore: false } }));
    await setup(list);

    const title = TestBed.inject(Title);
    expect(title.getTitle()).toBe('KnowHub');
    const canonical = document.querySelector('link[rel="canonical"]');
    expect(canonical?.getAttribute('href')).toContain('/');
  });
});
