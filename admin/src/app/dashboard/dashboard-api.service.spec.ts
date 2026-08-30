import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { AdminStatsResponse } from '@knowhub/contracts';
import { beforeEach, describe, expect, it } from 'vitest';

import { KNOWHUB_API_BASE_URL } from '../auth/knowhub-api-url';
import { DashboardApiService } from './dashboard-api.service';

const STATS: AdminStatsResponse = {
  users: { total: 42, students: 30, teachers: 12 },
  content: { published: 8, inReview: 3 },
  attempts: { graded: 100, passed: 60, passRatePercent: 60 },
  moderationQueueDepth: 5,
  computedAt: '2026-08-30T10:00:00.000Z',
};

describe('DashboardApiService', () => {
  let service: DashboardApiService;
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
    service = TestBed.inject(DashboardApiService);
    httpMock = TestBed.inject(HttpTestingController);
  });

  it('fetches platform stats with credentials', async () => {
    const promise = new Promise((resolve) => service.getStats().subscribe(resolve));

    const req = httpMock.expectOne('https://api.test/v1/admin/stats');
    expect(req.request.method).toBe('GET');
    expect(req.request.withCredentials).toBe(true);
    req.flush(STATS);

    await expect(promise).resolves.toEqual(STATS);
    httpMock.verify();
  });

  it('rejects a response with a null passRatePercent as null, not coerced', async () => {
    const zeroAttempts: AdminStatsResponse = {
      ...STATS,
      attempts: { graded: 0, passed: 0, passRatePercent: null },
    };
    const promise = new Promise((resolve) => service.getStats().subscribe(resolve));

    const req = httpMock.expectOne('https://api.test/v1/admin/stats');
    req.flush(zeroAttempts);

    await expect(promise).resolves.toMatchObject({
      attempts: { graded: 0, passed: 0, passRatePercent: null },
    });
    httpMock.verify();
  });
});
