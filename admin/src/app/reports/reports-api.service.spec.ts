import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { Report, ReportsResponse } from '@knowhub/contracts';
import { beforeEach, describe, expect, it } from 'vitest';

import { KNOWHUB_API_BASE_URL } from '../auth/knowhub-api-url';
import { ReportsApiService } from './reports-api.service';

const REPORT_ID = '0192b2e0-0000-7000-8000-0000000000e9';
const TARGET_ID = '0192b2e0-0000-7000-8000-0000000000ea';

const reportBody: Report = {
  id: REPORT_ID,
  reporterId: '0192b2e0-0000-7000-8000-0000000000eb',
  targetType: 'content',
  targetId: TARGET_ID,
  reason: 'spam',
  details: null,
  status: 'open',
  resolvedBy: null,
  resolvedAt: null,
  createdAt: '2026-08-04T10:00:00.000Z',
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

  it('fetches reports with optional status/targetType filters', async () => {
    const promise = new Promise((resolve) =>
      service.getReports({ status: 'open', targetType: 'content' }).subscribe(resolve),
    );

    const req = httpMock.expectOne(
      (r) =>
        r.url === 'https://api.test/v1/moderation/reports' &&
        r.params.get('status') === 'open' &&
        r.params.get('targetType') === 'content',
    );
    expect(req.request.method).toBe('GET');
    expect(req.request.withCredentials).toBe(true);
    req.flush({ data: [reportBody], meta: { hasMore: false } } satisfies ReportsResponse);

    await expect(promise).resolves.toMatchObject({ data: [{ id: REPORT_ID }] });
    httpMock.verify();
  });

  it('resolves a report with the given status', async () => {
    const promise = new Promise((resolve) =>
      service.resolve(REPORT_ID, { status: 'resolved' }).subscribe(resolve),
    );

    const req = httpMock.expectOne(`https://api.test/v1/moderation/reports/${REPORT_ID}/resolve`);
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({ status: 'resolved' });
    req.flush({ ...reportBody, status: 'resolved' } satisfies Report);

    await expect(promise).resolves.toMatchObject({ status: 'resolved' });
    httpMock.verify();
  });

  it('dismisses a report', async () => {
    const promise = new Promise((resolve) =>
      service.resolve(REPORT_ID, { status: 'dismissed' }).subscribe(resolve),
    );

    const req = httpMock.expectOne(`https://api.test/v1/moderation/reports/${REPORT_ID}/resolve`);
    expect(req.request.body).toEqual({ status: 'dismissed' });
    req.flush({ ...reportBody, status: 'dismissed' } satisfies Report);

    await promise;
    httpMock.verify();
  });
});
