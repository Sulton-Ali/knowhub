import { HttpErrorResponse, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';

import { KNOWHUB_API_BASE_URL } from '../auth/knowhub-api-url';
import { ReportsApiService } from './reports-api.service';

const CREATED = {
  id: '0192b2e0-0000-7000-8000-000000000f10',
  reporterId: 'user-1',
  targetType: 'content',
  targetId: '0192b2e0-0000-7000-8000-000000000001',
  reason: 'Spam',
  details: null,
  status: 'open',
  resolvedBy: null,
  resolvedAt: null,
  createdAt: '2026-08-30T00:00:00.000Z',
};

describe('ReportsApiService', () => {
  let service: ReportsApiService;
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
    service = TestBed.inject(ReportsApiService);
    httpMock = TestBed.inject(HttpTestingController);
  });

  it('posts the exact validated body with credentials to /reports', async () => {
    const promise = new Promise((resolve) =>
      service
        .file({
          targetType: 'content',
          targetId: '0192b2e0-0000-7000-8000-000000000001',
          reason: 'Spam',
        })
        .subscribe(resolve),
    );

    const req = httpMock.expectOne('https://api.test/v1/reports');
    expect(req.request.method).toBe('POST');
    expect(req.request.withCredentials).toBe(true);
    expect(req.request.body).toEqual({
      targetType: 'content',
      targetId: '0192b2e0-0000-7000-8000-000000000001',
      reason: 'Spam',
    });
    req.flush(CREATED);

    await expect(promise).resolves.toMatchObject({ status: 'open' });
    httpMock.verify();
  });

  it('includes details when present', async () => {
    const promise = new Promise((resolve) =>
      service
        .file({
          targetType: 'library_item',
          targetId: '0192b2e0-0000-7000-8000-000000000002',
          reason: 'Broken link',
          details: 'The link 404s.',
        })
        .subscribe(resolve),
    );

    const req = httpMock.expectOne('https://api.test/v1/reports');
    expect(req.request.body).toEqual({
      targetType: 'library_item',
      targetId: '0192b2e0-0000-7000-8000-000000000002',
      reason: 'Broken link',
      details: 'The link 404s.',
    });
    req.flush({ ...CREATED, targetType: 'library_item', details: 'The link 404s.' });

    await promise;
    httpMock.verify();
  });

  it('rejects an empty reason before ever reaching the network', () => {
    expect(() =>
      service.file({
        targetType: 'content',
        targetId: '0192b2e0-0000-7000-8000-000000000001',
        reason: '',
      }),
    ).toThrow();
    httpMock.expectNone('https://api.test/v1/reports');
  });

  it('surfaces a 401 UNAUTHENTICATED failure as an HttpErrorResponse', async () => {
    const failure = new Promise<unknown>((resolve) =>
      service
        .file({
          targetType: 'content',
          targetId: '0192b2e0-0000-7000-8000-000000000001',
          reason: 'Spam',
        })
        .subscribe({ error: resolve }),
    );

    const req = httpMock.expectOne('https://api.test/v1/reports');
    req.flush({ error: { code: 'UNAUTHENTICATED' } }, { status: 401, statusText: 'Unauthorized' });

    const error = await failure;
    expect(error).toBeInstanceOf(HttpErrorResponse);
    httpMock.verify();
  });
});
