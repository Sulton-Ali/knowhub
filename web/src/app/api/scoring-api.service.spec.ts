import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';

import { KNOWHUB_API_BASE_URL } from '../auth/knowhub-api-url';
import { ScoringApiService } from './scoring-api.service';

describe('ScoringApiService', () => {
  let service: ScoringApiService;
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
    service = TestBed.inject(ScoringApiService);
    httpMock = TestBed.inject(HttpTestingController);
  });

  it('reads /me/stats with credentials, including a nullable rank', async () => {
    const promise = new Promise((resolve) => service.meStats().subscribe(resolve));

    const req = httpMock.expectOne('https://api.test/v1/me/stats');
    expect(req.request.withCredentials).toBe(true);
    req.flush({
      totalPoints: 120,
      testsAttempted: 4,
      testsPassed: 3,
      certificatesCount: 1,
      currentStreakDays: 2,
      longestStreakDays: 5,
      lastActiveDate: '2026-08-20',
      rank: null,
      updatedAt: '2026-08-28T00:00:00.000Z',
    });

    await expect(promise).resolves.toMatchObject({ totalPoints: 120, rank: null });
    httpMock.verify();
  });

  it('paginates /me/points with a cursor, credentials only, no Accept-Language', async () => {
    const promise = new Promise((resolve) =>
      service.mePoints({ cursor: 'xyz' }).subscribe(resolve),
    );

    const req = httpMock.expectOne(
      (r) => r.url === 'https://api.test/v1/me/points' && r.method === 'GET',
    );
    expect(req.request.withCredentials).toBe(true);
    expect(req.request.params.get('cursor')).toBe('xyz');
    expect(req.request.headers.has('Accept-Language')).toBe(false);
    req.flush({
      data: [
        {
          id: '0192b2e0-0000-7000-8000-000000000e01',
          sourceType: 'test_attempt',
          sourceId: null,
          points: 10,
          reason: null,
          createdAt: '2026-08-20T00:00:00.000Z',
        },
      ],
      meta: { hasMore: false },
    });

    await expect(promise).resolves.toMatchObject({ data: [{ points: 10 }] });
    httpMock.verify();
  });

  it('reads /me/badges with credentials and the active Accept-Language', async () => {
    const promise = new Promise((resolve) => service.meBadges({}, 'ru').subscribe(resolve));

    const req = httpMock.expectOne('https://api.test/v1/me/badges');
    expect(req.request.withCredentials).toBe(true);
    expect(req.request.headers.get('Accept-Language')).toBe('ru');
    req.flush({
      data: [
        {
          id: '0192b2e0-0000-7000-8000-000000000b01',
          slug: 'first-pass',
          kind: 'automatic',
          iconMediaId: null,
          pointsReward: 5,
          locale: 'ru',
          translationFallback: false,
          name: 'Первый успех',
          description: 'Сдал первый тест',
          awardedAt: '2026-08-19T00:00:00.000Z',
          reason: null,
        },
      ],
      meta: { hasMore: false },
    });

    await expect(promise).resolves.toMatchObject({ data: [{ slug: 'first-pass' }] });
    httpMock.verify();
  });

  it('reads /leaderboard with no credentials and the flattened discriminated-union query', async () => {
    const promise = new Promise((resolve) =>
      service.leaderboard({ scope: 'global', period: 'weekly' }).subscribe(resolve),
    );

    const req = httpMock.expectOne(
      (r) => r.url === 'https://api.test/v1/leaderboard' && r.method === 'GET',
    );
    expect(req.request.withCredentials).toBe(false);
    expect(req.request.params.get('scope')).toBe('global');
    expect(req.request.params.get('period')).toBe('weekly');
    expect(req.request.params.has('scopeId')).toBe(false);
    req.flush({
      data: [
        {
          userId: '0192-user',
          displayName: 'Aziza Karimova',
          rank: 1,
          points: 100,
          computedAt: '2026-08-28T00:00:00.000Z',
        },
      ],
      meta: { hasMore: false },
    });

    await expect(promise).resolves.toMatchObject({ data: [{ rank: 1 }] });
    httpMock.verify();
  });

  it('rejects a scope=category leaderboard query with no scopeId before any request is sent', () => {
    expect(() => service.leaderboard({ scope: 'category' } as never)).toThrow();
    httpMock.verify();
  });
});
