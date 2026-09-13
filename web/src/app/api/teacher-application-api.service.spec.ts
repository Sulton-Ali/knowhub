import { HttpErrorResponse, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';

import { KNOWHUB_API_BASE_URL } from '../auth/knowhub-api-url';
import { TeacherApplicationApiService } from './teacher-application-api.service';

const CREATED = {
  id: '0192b2e0-0000-7000-8000-000000000f02',
  userId: 'user-1',
  applicant: { id: 'user-1', displayName: 'User One' },
  motivation: 'I love teaching.',
  credentials: 'PhD in Mathematics.',
  subjectIds: ['0192b2e0-0000-7000-8000-000000000c01'],
  status: 'pending',
  reviewedBy: null,
  reviewedAt: null,
  reason: null,
  createdAt: '2026-08-30T00:00:00.000Z',
};

const MINE = {
  id: '0192b2e0-0000-7000-8000-000000000f01',
  status: 'pending',
  reason: null,
  createdAt: '2026-08-20T00:00:00.000Z',
  reviewedAt: null,
};

describe('TeacherApplicationApiService', () => {
  let service: TeacherApplicationApiService;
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
    service = TestBed.inject(TeacherApplicationApiService);
    httpMock = TestBed.inject(HttpTestingController);
  });

  it('posts the exact validated body with credentials to /me/teacher-application', async () => {
    const promise = new Promise((resolve) =>
      service
        .apply({
          motivation: 'I love teaching.',
          credentials: 'PhD in Mathematics.',
          subjectIds: ['0192b2e0-0000-7000-8000-000000000c01'],
        })
        .subscribe(resolve),
    );

    const req = httpMock.expectOne('https://api.test/v1/me/teacher-application');
    expect(req.request.method).toBe('POST');
    expect(req.request.withCredentials).toBe(true);
    expect(req.request.body).toEqual({
      motivation: 'I love teaching.',
      credentials: 'PhD in Mathematics.',
      subjectIds: ['0192b2e0-0000-7000-8000-000000000c01'],
    });
    req.flush(CREATED);

    await expect(promise).resolves.toMatchObject({ status: 'pending' });
    httpMock.verify();
  });

  it('rejects an empty motivation before ever reaching the network', () => {
    expect(() =>
      service.apply({
        motivation: '',
        credentials: 'PhD in Mathematics.',
        subjectIds: ['0192b2e0-0000-7000-8000-000000000c01'],
      }),
    ).toThrow();
    httpMock.expectNone('https://api.test/v1/me/teacher-application');
  });

  it('gets the caller’s latest application with credentials', async () => {
    const promise = new Promise((resolve) => service.getMine().subscribe(resolve));

    const req = httpMock.expectOne('https://api.test/v1/me/teacher-application');
    expect(req.request.method).toBe('GET');
    expect(req.request.withCredentials).toBe(true);
    req.flush(MINE);

    await expect(promise).resolves.toMatchObject({ status: 'pending' });
    httpMock.verify();
  });

  it('surfaces 404 NOT_FOUND for a caller who has never applied', async () => {
    const failure = new Promise<unknown>((resolve) =>
      service.getMine().subscribe({ error: resolve }),
    );

    const req = httpMock.expectOne('https://api.test/v1/me/teacher-application');
    req.flush({ error: { code: 'NOT_FOUND' } }, { status: 404, statusText: 'Not Found' });

    const error = await failure;
    expect(error).toBeInstanceOf(HttpErrorResponse);
    httpMock.verify();
  });
});
