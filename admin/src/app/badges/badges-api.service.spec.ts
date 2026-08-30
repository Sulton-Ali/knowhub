import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { AdminBadgesResponse, BadgeDefinition } from '@knowhub/contracts';
import { beforeEach, describe, expect, it } from 'vitest';

import { KNOWHUB_API_BASE_URL } from '../auth/knowhub-api-url';
import { BadgesApiService } from './badges-api.service';

const BADGE: BadgeDefinition = {
  id: '0192b2e0-0000-7000-8000-0000000000f1',
  slug: 'first-pass',
  kind: 'automatic',
  iconMediaId: null,
  rule: { type: 'tests_passed', count: 1 },
  pointsReward: 10,
  isActive: true,
  locale: 'uz',
  translationFallback: false,
  name: 'Birinchi oʻtish',
  description: 'Birinchi testdan oʻting',
};

describe('BadgesApiService', () => {
  let service: BadgesApiService;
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
    service = TestBed.inject(BadgesApiService);
    httpMock = TestBed.inject(HttpTestingController);
  });

  it('fetches badges with cursor params and an Accept-Language header, including inactive', async () => {
    const promise = new Promise((resolve) =>
      service.getBadges({ cursor: 'c1' }, 'ru').subscribe(resolve),
    );

    const req = httpMock.expectOne(
      (r) => r.url === 'https://api.test/v1/admin/badges' && r.params.get('cursor') === 'c1',
    );
    expect(req.request.method).toBe('GET');
    expect(req.request.withCredentials).toBe(true);
    expect(req.request.headers.get('Accept-Language')).toBe('ru');
    req.flush({ data: [BADGE], meta: { hasMore: false } } satisfies AdminBadgesResponse);

    await expect(promise).resolves.toMatchObject({ data: [{ id: BADGE.id }] });
    httpMock.verify();
  });

  it('creates a badge against POST /admin/badges with the parsed body and locale header', async () => {
    const promise = new Promise((resolve) =>
      service
        .createBadge(
          {
            slug: 'first-pass',
            kind: 'automatic',
            rule: { type: 'tests_passed', count: 1 },
            pointsReward: 10,
            translations: { uz: { name: 'Birinchi', description: 'Tavsif' } },
          },
          'uz',
        )
        .subscribe(resolve),
    );

    const req = httpMock.expectOne('https://api.test/v1/admin/badges');
    expect(req.request.method).toBe('POST');
    expect(req.request.headers.get('Accept-Language')).toBe('uz');
    expect(req.request.body).toEqual({
      slug: 'first-pass',
      kind: 'automatic',
      rule: { type: 'tests_passed', count: 1 },
      pointsReward: 10,
      translations: { uz: { name: 'Birinchi', description: 'Tavsif' } },
    });
    req.flush(BADGE);

    await expect(promise).resolves.toEqual(BADGE);
    httpMock.verify();
  });

  it('patches a badge against PATCH /admin/badges/{id}', async () => {
    const promise = new Promise((resolve) =>
      service.patchBadge(BADGE.id, { isActive: false }, 'uz').subscribe(resolve),
    );

    const req = httpMock.expectOne(`https://api.test/v1/admin/badges/${BADGE.id}`);
    expect(req.request.method).toBe('PATCH');
    expect(req.request.body).toEqual({ isActive: false });
    req.flush({ ...BADGE, isActive: false });

    await expect(promise).resolves.toMatchObject({ isActive: false });
    httpMock.verify();
  });

  it('deletes a badge against DELETE /admin/badges/{id}', async () => {
    const promise = new Promise((resolve) => service.deleteBadge(BADGE.id).subscribe(resolve));

    const req = httpMock.expectOne(`https://api.test/v1/admin/badges/${BADGE.id}`);
    expect(req.request.method).toBe('DELETE');
    req.flush(null, { status: 204, statusText: 'No Content' });

    await promise;
    httpMock.verify();
  });
});
