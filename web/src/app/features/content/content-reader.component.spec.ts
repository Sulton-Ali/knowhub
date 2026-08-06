import { HttpErrorResponse } from '@angular/common/http';
import { ApplicationInitStatus, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap } from '@angular/router';
import type { ContentDetailResponse } from '@knowhub/contracts';
import { Subject, of, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';

import { ContentApiService } from '../../api/content-api.service';
import { provideKnowhubI18n } from '../../i18n/provide-knowhub-i18n';
import { ContentReaderComponent } from './content-reader.component';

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
});
