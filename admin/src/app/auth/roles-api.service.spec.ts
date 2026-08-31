import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { MeRolesResponse } from '@knowhub/contracts';
import { beforeEach, describe, expect, it } from 'vitest';

import { KNOWHUB_API_BASE_URL } from './knowhub-api-url';
import { RolesApiService } from './roles-api.service';

describe('RolesApiService', () => {
  let service: RolesApiService;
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
    service = TestBed.inject(RolesApiService);
    httpMock = TestBed.inject(HttpTestingController);
  });

  it('fetches the caller’s own roles with credentials', async () => {
    const response: MeRolesResponse = { roles: ['student'] };
    const promise = new Promise((resolve) => service.getMine().subscribe(resolve));

    const req = httpMock.expectOne('https://api.test/v1/me/roles');
    expect(req.request.method).toBe('GET');
    expect(req.request.withCredentials).toBe(true);
    req.flush(response);

    await expect(promise).resolves.toEqual(response);
    httpMock.verify();
  });
});
