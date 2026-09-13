import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { TeacherApplication, TeacherApplicationsResponse } from '@knowhub/contracts';
import { beforeEach, describe, expect, it } from 'vitest';

import { KNOWHUB_API_BASE_URL } from '../auth/knowhub-api-url';
import { TeacherApplicationsApiService } from './teacher-applications-api.service';

const APPLICATION_ID = '0192b2e0-0000-7000-8000-0000000000f1';
const USER_ID = '0192b2e0-0000-7000-8000-0000000000f2';

const applicationBody: TeacherApplication = {
  id: APPLICATION_ID,
  userId: USER_ID,
  applicant: { id: USER_ID, displayName: 'Applicant User' },
  motivation: 'I want to teach math to high schoolers.',
  credentials: 'MSc Mathematics, 5 years tutoring.',
  subjectIds: ['0192b2e0-0000-7000-8000-0000000000f3'],
  status: 'pending',
  reviewedBy: null,
  reviewedAt: null,
  reason: null,
  createdAt: '2026-08-04T10:00:00.000Z',
};

describe('TeacherApplicationsApiService', () => {
  let service: TeacherApplicationsApiService;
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
    service = TestBed.inject(TeacherApplicationsApiService);
    httpMock = TestBed.inject(HttpTestingController);
  });

  it('fetches applications with an optional status filter', async () => {
    const promise = new Promise((resolve) =>
      service.getApplications({ status: 'pending' }).subscribe(resolve),
    );

    const req = httpMock.expectOne(
      (r) =>
        r.url === 'https://api.test/v1/moderation/applications' &&
        r.params.get('status') === 'pending',
    );
    expect(req.request.method).toBe('GET');
    expect(req.request.withCredentials).toBe(true);
    req.flush({
      data: [applicationBody],
      meta: { hasMore: false },
    } satisfies TeacherApplicationsResponse);

    await expect(promise).resolves.toMatchObject({ data: [{ id: APPLICATION_ID }] });
    httpMock.verify();
  });

  it('decides approved with an empty-of-reason body', async () => {
    const promise = new Promise((resolve) =>
      service.decide(APPLICATION_ID, { decision: 'approved' }).subscribe(resolve),
    );

    const req = httpMock.expectOne(
      `https://api.test/v1/moderation/applications/${APPLICATION_ID}/decide`,
    );
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({ decision: 'approved' });
    req.flush({ ...applicationBody, status: 'verified' } satisfies TeacherApplication);

    await expect(promise).resolves.toMatchObject({ status: 'verified' });
    httpMock.verify();
  });

  it('decides rejected with the reason in the body', async () => {
    const promise = new Promise((resolve) =>
      service
        .decide(APPLICATION_ID, { decision: 'rejected', reason: 'credentials unverifiable' })
        .subscribe(resolve),
    );

    const req = httpMock.expectOne(
      `https://api.test/v1/moderation/applications/${APPLICATION_ID}/decide`,
    );
    expect(req.request.body).toEqual({
      decision: 'rejected',
      reason: 'credentials unverifiable',
    });
    req.flush({
      ...applicationBody,
      status: 'rejected',
      reason: 'credentials unverifiable',
    } satisfies TeacherApplication);

    await promise;
    httpMock.verify();
  });

  it('rejects a client-side reason shorter than 10 characters before sending', () => {
    expect(() =>
      service.decide(APPLICATION_ID, { decision: 'rejected', reason: 'short' }),
    ).toThrow();
    httpMock.expectNone(`https://api.test/v1/moderation/applications/${APPLICATION_ID}/decide`);
  });
});
