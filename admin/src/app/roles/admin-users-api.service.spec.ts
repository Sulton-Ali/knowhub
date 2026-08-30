import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { AdminUser, AdminUsersResponse } from '@knowhub/contracts';
import { beforeEach, describe, expect, it } from 'vitest';

import { KNOWHUB_API_BASE_URL } from '../auth/knowhub-api-url';
import { AdminUsersApiService } from './admin-users-api.service';

const USER_ID = '0192b2e0-0000-7000-8000-0000000000d1';

const userBody: AdminUser = {
  id: USER_ID,
  email: 'teacher@example.com',
  name: 'Teacher One',
  firstName: 'Teacher',
  lastName: 'One',
  status: 'active',
  roles: ['student'],
  createdAt: '2026-08-04T10:00:00.000Z',
};

describe('AdminUsersApiService', () => {
  let service: AdminUsersApiService;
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
    service = TestBed.inject(AdminUsersApiService);
    httpMock = TestBed.inject(HttpTestingController);
  });

  it('fetches users with role/status/q filters', async () => {
    const promise = new Promise((resolve) =>
      service.getUsers({ role: 'teacher', status: 'active', q: 'teach' }).subscribe(resolve),
    );

    const req = httpMock.expectOne(
      (r) =>
        r.url === 'https://api.test/v1/admin/users' &&
        r.params.get('role') === 'teacher' &&
        r.params.get('status') === 'active' &&
        r.params.get('q') === 'teach',
    );
    expect(req.request.method).toBe('GET');
    expect(req.request.withCredentials).toBe(true);
    req.flush({ data: [userBody], meta: { hasMore: false } } satisfies AdminUsersResponse);

    await expect(promise).resolves.toMatchObject({ data: [{ id: USER_ID }] });
    httpMock.verify();
  });

  it('grants a role via POST /admin/users/{id}/roles', async () => {
    const promise = new Promise((resolve) =>
      service.grantRole(USER_ID, 'teacher').subscribe(resolve),
    );

    const req = httpMock.expectOne(`https://api.test/v1/admin/users/${USER_ID}/roles`);
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({ role: 'teacher' });
    req.flush({ ...userBody, roles: ['student', 'teacher'] } satisfies AdminUser);

    await expect(promise).resolves.toMatchObject({ roles: ['student', 'teacher'] });
    httpMock.verify();
  });

  it('revokes a role via DELETE /admin/users/{id}/roles?role=', async () => {
    const promise = new Promise((resolve) =>
      service.revokeRole(USER_ID, 'teacher').subscribe(resolve),
    );

    const req = httpMock.expectOne(
      (r) =>
        r.url === `https://api.test/v1/admin/users/${USER_ID}/roles` &&
        r.params.get('role') === 'teacher',
    );
    expect(req.request.method).toBe('DELETE');
    req.flush({ ...userBody, roles: ['student'] } satisfies AdminUser);

    await expect(promise).resolves.toMatchObject({ roles: ['student'] });
    httpMock.verify();
  });
});
