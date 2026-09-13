import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';

import { KNOWHUB_API_BASE_URL } from '../auth/knowhub-api-url';
import { ModerationApiService } from './moderation-api.service';

const CONTENT_ID = '0192b2e0-0000-7000-8000-0000000000a1';

const queueBody = {
  data: [
    {
      targetType: 'content',
      targetId: CONTENT_ID,
      title: 'A post awaiting review',
      locale: 'uz',
      authorId: '0192b2e0-0000-7000-8000-0000000000b1',
      author: { id: '0192b2e0-0000-7000-8000-0000000000b1', displayName: 'Author One' },
      submittedAt: '2026-08-04T10:00:00.000Z',
      revisionNo: null,
    },
  ],
  meta: { hasMore: false },
};

const reviewBody = {
  id: '0192b2e0-0000-7000-8000-0000000000c1',
  targetType: 'content',
  targetId: CONTENT_ID,
  revisionNo: null,
  reviewerId: '0192b2e0-0000-7000-8000-0000000000d1',
  decision: 'approved',
  reason: null,
  createdAt: '2026-08-04T10:05:00.000Z',
};

describe('ModerationApiService', () => {
  let service: ModerationApiService;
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
    service = TestBed.inject(ModerationApiService);
    httpMock = TestBed.inject(HttpTestingController);
  });

  it('fetches the queue with an optional targetType filter', async () => {
    const promise = new Promise((resolve) =>
      service.getQueue({ targetType: 'content' }).subscribe(resolve),
    );

    const req = httpMock.expectOne(
      (r) =>
        r.url === 'https://api.test/v1/moderation/queue' &&
        r.params.get('targetType') === 'content',
    );
    expect(req.request.method).toBe('GET');
    expect(req.request.withCredentials).toBe(true);
    req.flush(queueBody);

    await expect(promise).resolves.toMatchObject({
      data: [{ targetType: 'content', targetId: CONTENT_ID }],
    });
    httpMock.verify();
  });

  it('approves a target with an empty body', async () => {
    const promise = new Promise((resolve) =>
      service.approve('content', CONTENT_ID).subscribe(resolve),
    );

    const req = httpMock.expectOne(`https://api.test/v1/moderation/content/${CONTENT_ID}/approve`);
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({});
    req.flush(reviewBody);

    await expect(promise).resolves.toMatchObject({ decision: 'approved' });
    httpMock.verify();
  });

  it('rejects a target, defaulting decision to "rejected"', async () => {
    const promise = new Promise((resolve) =>
      service.reject('content', CONTENT_ID, { reason: 'not good enough' }).subscribe(resolve),
    );

    const req = httpMock.expectOne(`https://api.test/v1/moderation/content/${CONTENT_ID}/reject`);
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({ reason: 'not good enough', decision: 'rejected' });
    req.flush({ ...reviewBody, decision: 'rejected', reason: 'not good enough' });

    await expect(promise).resolves.toMatchObject({ decision: 'rejected' });
    httpMock.verify();
  });

  it('rejects a client-side reason shorter than 10 characters before sending', () => {
    // `moderationRejectRequestSchema.parse` runs synchronously in `reject()`, before the
    // HTTP call — mirrors the DB's `length(trim(reason)) >= 10` rule client-side.
    expect(() => service.reject('content', CONTENT_ID, { reason: 'short' })).toThrow();
    httpMock.expectNone(`https://api.test/v1/moderation/content/${CONTENT_ID}/reject`);
  });

  it('sends changes_requested as the decision when given', async () => {
    const promise = new Promise((resolve) =>
      service
        .reject('content', CONTENT_ID, {
          reason: 'please rework the summary',
          decision: 'changes_requested',
        })
        .subscribe(resolve),
    );

    const req = httpMock.expectOne(`https://api.test/v1/moderation/content/${CONTENT_ID}/reject`);
    expect(req.request.body).toEqual({
      reason: 'please rework the summary',
      decision: 'changes_requested',
    });
    req.flush({
      ...reviewBody,
      decision: 'changes_requested',
      reason: 'please rework the summary',
    });

    await promise;
    httpMock.verify();
  });

  it('reads the content revision diff', async () => {
    const diffItem = {
      id: CONTENT_ID,
      type: 'post',
      status: 'published',
      categoryId: '0192b2e0-0000-7000-8000-0000000000e1',
      authorId: '0192b2e0-0000-7000-8000-0000000000b1',
      coverMediaId: null,
      videoProvider: null,
      videoUrl: null,
      videoId: null,
      videoDurationSeconds: null,
      accessLevel: 'public',
      originalLocale: 'uz',
      readingTimeMinutes: 1,
      viewCount: 0,
      publishedAt: '2026-08-04T10:00:00.000Z',
      createdAt: '2026-08-04T10:00:00.000Z',
      updatedAt: '2026-08-04T10:00:00.000Z',
      translations: [
        {
          locale: 'uz',
          title: 'Live title',
          slug: 'live-title',
          summary: null,
          bodyJson: { type: 'doc', content: [] },
          bodyHtml: '<p>a</p>',
        },
      ],
    };
    const diffBody = {
      live: diffItem,
      pending: {
        ...diffItem,
        accessLevel: 'registered',
        translations: [
          {
            locale: 'uz',
            title: 'Pending title',
            slug: 'live-title',
            summary: null,
            bodyJson: { type: 'doc', content: [] },
            bodyHtml: '<p>b</p>',
          },
        ],
      },
    };

    const promise = new Promise((resolve) => service.getContentDiff(CONTENT_ID).subscribe(resolve));

    const req = httpMock.expectOne(`https://api.test/v1/moderation/content/${CONTENT_ID}/diff`);
    expect(req.request.method).toBe('GET');
    req.flush(diffBody);

    await expect(promise).resolves.toMatchObject({
      live: { accessLevel: 'public' },
      pending: { accessLevel: 'registered' },
    });
    httpMock.verify();
  });

  it('reads the per-target moderation detail', async () => {
    const libraryItemId = '0192b2e0-0000-7000-8000-0000000000f1';
    const detailBody = {
      targetType: 'library_item',
      item: {
        id: libraryItemId,
        itemType: 'article',
        categoryId: '0192b2e0-0000-7000-8000-0000000000e1',
        submittedBy: '0192b2e0-0000-7000-8000-0000000000b1',
        status: 'in_review',
        url: 'https://example.com/a',
        sourceName: null,
        authorName: null,
        publishedYear: null,
        contentLocale: 'uz',
        locale: 'uz',
        translationFallback: false,
        title: 'A library submission',
        description: 'desc',
        lastCheckedAt: null,
        isReachable: null,
        createdAt: '2026-08-04T10:00:00.000Z',
        updatedAt: '2026-08-04T10:00:00.000Z',
      },
      author: { id: '0192b2e0-0000-7000-8000-0000000000b1', displayName: 'Author One' },
    };

    const promise = new Promise((resolve) =>
      service.getDetail('library_item', libraryItemId).subscribe(resolve),
    );

    const req = httpMock.expectOne(`https://api.test/v1/moderation/library_item/${libraryItemId}`);
    expect(req.request.method).toBe('GET');
    req.flush(detailBody);

    await expect(promise).resolves.toMatchObject({
      targetType: 'library_item',
      item: { id: libraryItemId, title: 'A library submission' },
    });
    httpMock.verify();
  });
});
