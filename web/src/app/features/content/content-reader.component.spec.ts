import { HttpErrorResponse } from '@angular/common/http';
import { ApplicationInitStatus, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { ActivatedRoute, convertToParamMap } from '@angular/router';
import type { ContentDetailResponse } from '@knowhub/contracts';
import { Subject, of, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';

import { ContentApiService } from '../../api/content-api.service';
import { AuthSessionService } from '../../auth/auth-session.service';
import { provideKnowhubI18n } from '../../i18n/provide-knowhub-i18n';
import { ContentReaderComponent } from './content-reader.component';
import { TranslationFallbackBannerComponent } from './translation-fallback-banner.component';
import { ReportButtonComponent } from '../reports/report-button.component';

const mockDetail: ContentDetailResponse = {
  id: '0192b2e0-0000-7000-8000-000000000001',
  type: 'post',
  status: 'published',
  categoryId: '0192b2e0-0000-7000-8000-000000000002',
  authorId: '0192b2e0-0000-7000-8000-000000000003',
  coverMediaId: null,
  videoProvider: null,
  videoUrl: null,
  videoId: null,
  videoDurationSeconds: null,
  accessLevel: 'public',
  originalLocale: 'uz',
  locale: 'uz',
  translationFallback: false,
  title: 'Found post',
  slug: 'found',
  summary: null,
  bodyHtml: '<p>Hello</p>',
  readingTimeMinutes: 1,
  viewCount: 0,
  publishedAt: '2026-08-01T10:00:00.000Z',
  gallery: [],
};

describe('ContentReaderComponent', () => {
  it('refetches after a failed load when the slug changes', async () => {
    const paramMap$ = new Subject<ReturnType<typeof convertToParamMap>>();
    const getBySlug = vi
      .fn()
      .mockReturnValueOnce(
        throwError(
          () =>
            new HttpErrorResponse({
              status: 404,
              error: { error: { code: 'NOT_FOUND' } },
            }),
        ),
      )
      .mockReturnValueOnce(of(mockDetail));

    await TestBed.configureTestingModule({
      imports: [ContentReaderComponent],
      providers: [
        provideZonelessChangeDetection(),
        ...provideKnowhubI18n(),
        {
          provide: ActivatedRoute,
          useValue: {
            paramMap: paramMap$.asObservable(),
            queryParamMap: of(convertToParamMap({})),
          },
        },
        { provide: ContentApiService, useValue: { getBySlug } },
      ],
    }).compileComponents();
    await TestBed.inject(ApplicationInitStatus).donePromise;

    const fixture = TestBed.createComponent(ContentReaderComponent);

    paramMap$.next(convertToParamMap({ slug: 'missing' }));
    await vi.waitFor(() => expect(fixture.componentInstance.errorCode()).toBe('NOT_FOUND'));
    expect(getBySlug).toHaveBeenCalledTimes(1);

    paramMap$.next(convertToParamMap({ slug: 'found' }));
    await vi.waitFor(() => expect(fixture.componentInstance.item()?.slug).toBe('found'));
    expect(getBySlug).toHaveBeenCalledTimes(2);
    expect(fixture.componentInstance.errorCode()).toBeNull();
  });

  it('renders the gallery grid for a photo_gallery item with images', async () => {
    const galleryDetail: ContentDetailResponse = {
      ...mockDetail,
      type: 'photo_gallery',
      gallery: [
        {
          mediaId: '0192b2e0-0000-7000-8000-000000000010',
          sortOrder: 0,
          blurhash: null,
          variants: [{ label: 'sm', format: 'jpeg', url: 'https://cdn.example/a.jpeg' }],
          caption: {},
        },
      ],
    };
    const getBySlug = vi.fn().mockReturnValue(of(galleryDetail));

    await TestBed.configureTestingModule({
      imports: [ContentReaderComponent],
      providers: [
        provideZonelessChangeDetection(),
        ...provideKnowhubI18n(),
        {
          provide: ActivatedRoute,
          useValue: {
            paramMap: of(convertToParamMap({ slug: 'found' })),
            queryParamMap: of(convertToParamMap({})),
          },
        },
        { provide: ContentApiService, useValue: { getBySlug } },
      ],
    }).compileComponents();
    await TestBed.inject(ApplicationInitStatus).donePromise;

    const fixture = TestBed.createComponent(ContentReaderComponent);
    fixture.detectChanges();
    await vi.waitFor(() => expect(fixture.componentInstance.item()).not.toBeNull());
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('app-content-gallery')).not.toBeNull();
  });

  it('shows the empty-gallery placeholder for a photo_gallery item with no images', async () => {
    const emptyGalleryDetail: ContentDetailResponse = { ...mockDetail, type: 'photo_gallery' };
    const getBySlug = vi.fn().mockReturnValue(of(emptyGalleryDetail));

    await TestBed.configureTestingModule({
      imports: [ContentReaderComponent],
      providers: [
        provideZonelessChangeDetection(),
        ...provideKnowhubI18n(),
        {
          provide: ActivatedRoute,
          useValue: {
            paramMap: of(convertToParamMap({ slug: 'found' })),
            queryParamMap: of(convertToParamMap({})),
          },
        },
        { provide: ContentApiService, useValue: { getBySlug } },
      ],
    }).compileComponents();
    await TestBed.inject(ApplicationInitStatus).donePromise;

    const fixture = TestBed.createComponent(ContentReaderComponent);
    fixture.detectChanges();
    await vi.waitFor(() => expect(fixture.componentInstance.item()).not.toBeNull());
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('app-content-gallery')).toBeNull();
    expect(fixture.nativeElement.textContent).toContain('Bu galereyada hali fotosurat yo‘q');
  });
});

describe('ContentReaderComponent — report affordance', () => {
  const SIGNED_IN = {
    user: { id: 'u1', email: 'reader@example.com', name: 'Reader', emailVerified: true },
  };

  async function setupWithSession(session: unknown) {
    const getBySlug = vi.fn().mockReturnValue(of(mockDetail));

    await TestBed.configureTestingModule({
      imports: [ContentReaderComponent],
      providers: [
        provideZonelessChangeDetection(),
        ...provideKnowhubI18n(),
        {
          provide: ActivatedRoute,
          useValue: {
            paramMap: of(convertToParamMap({ slug: 'found' })),
            queryParamMap: of(convertToParamMap({})),
          },
        },
        { provide: ContentApiService, useValue: { getBySlug } },
        { provide: AuthSessionService, useValue: { session: () => session } },
      ],
    }).compileComponents();
    await TestBed.inject(ApplicationInitStatus).donePromise;

    const fixture = TestBed.createComponent(ContentReaderComponent);
    fixture.detectChanges();
    await vi.waitFor(() => expect(fixture.componentInstance.item()).not.toBeNull());
    fixture.detectChanges();
    return fixture;
  }

  it('passes the content id and target type to the report button when signed in', async () => {
    const fixture = await setupWithSession(SIGNED_IN);

    const reportButton = fixture.debugElement.query(By.directive(ReportButtonComponent));
    expect(reportButton).not.toBeNull();
    expect(reportButton.componentInstance.targetType()).toBe('content');
    expect(reportButton.componentInstance.targetId()).toBe(mockDetail.id);
    expect(
      fixture.nativeElement.querySelector('[data-testid="report-button-trigger"]'),
    ).not.toBeNull();
  });

  it('shows no report trigger when signed out', async () => {
    const fixture = await setupWithSession(null);

    expect(fixture.nativeElement.querySelector('[data-testid="report-button-trigger"]')).toBeNull();
  });
});

describe('ContentReaderComponent — translation fallback banner', () => {
  async function setupWithDetail(detail: ContentDetailResponse) {
    const getBySlug = vi.fn().mockReturnValue(of(detail));

    await TestBed.configureTestingModule({
      imports: [ContentReaderComponent],
      providers: [
        provideZonelessChangeDetection(),
        ...provideKnowhubI18n(),
        {
          provide: ActivatedRoute,
          useValue: {
            paramMap: of(convertToParamMap({ slug: 'found' })),
            queryParamMap: of(convertToParamMap({})),
          },
        },
        { provide: ContentApiService, useValue: { getBySlug } },
      ],
    }).compileComponents();
    await TestBed.inject(ApplicationInitStatus).donePromise;

    const fixture = TestBed.createComponent(ContentReaderComponent);
    fixture.detectChanges();
    await vi.waitFor(() => expect(fixture.componentInstance.item()).not.toBeNull());
    fixture.detectChanges();
    return fixture;
  }

  it('wires the item translationFallback flag into the banner and renders it when true', async () => {
    const fixture = await setupWithDetail({ ...mockDetail, translationFallback: true });

    const banner = fixture.debugElement.query(By.directive(TranslationFallbackBannerComponent));
    expect(banner).not.toBeNull();
    expect(banner.componentInstance.translationFallback()).toBe(true);
    expect(fixture.nativeElement.querySelector('[role="status"]')).not.toBeNull();
  });

  it('does not render the banner status when translationFallback is false', async () => {
    const fixture = await setupWithDetail({ ...mockDetail, translationFallback: false });

    const banner = fixture.debugElement.query(By.directive(TranslationFallbackBannerComponent));
    expect(banner).not.toBeNull();
    expect(banner.componentInstance.translationFallback()).toBe(false);
    expect(fixture.nativeElement.querySelector('[role="status"]')).toBeNull();
  });
});
