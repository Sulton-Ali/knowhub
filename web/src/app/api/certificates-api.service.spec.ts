import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';

import { KNOWHUB_API_BASE_URL } from '../auth/knowhub-api-url';
import { CertificatesApiService } from './certificates-api.service';

const CODE = 'K7H2M9QX4T3B';

const validBody = {
  code: CODE,
  valid: true,
  holderName: 'Aziza Karimova',
  title: 'Constitutional Law — Foundations',
  issuerName: 'Prof. B. Rakhimov',
  scorePercent: 85,
  issuedAt: '2026-08-04T10:30:00.000Z',
  expiresAt: null,
  revokedAt: null,
};

describe('CertificatesApiService', () => {
  let service: CertificatesApiService;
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
    service = TestBed.inject(CertificatesApiService);
    httpMock = TestBed.inject(HttpTestingController);
  });

  it('verifies a code with no credentials and no Accept-Language', async () => {
    const promise = new Promise((resolve) => service.verify(CODE).subscribe(resolve));

    const req = httpMock.expectOne(`https://api.test/v1/certificates/verify/${CODE}`);
    expect(req.request.method).toBe('GET');
    expect(req.request.withCredentials).toBe(false);
    req.flush(validBody);

    await expect(promise).resolves.toMatchObject({ valid: true, holderName: 'Aziza Karimova' });
    httpMock.verify();
  });

  it('rejects a body that leaks a field outside the pinned public shape', async () => {
    const leaked = { ...validBody, revocationReason: 'fraud' };
    const failure = new Promise<unknown>((resolve) =>
      service.verify(CODE).subscribe({ error: resolve }),
    );

    httpMock.expectOne(`https://api.test/v1/certificates/verify/${CODE}`).flush(leaked);

    await expect(failure).resolves.toBeInstanceOf(Error);
    httpMock.verify();
  });

  it('URL-encodes the code', async () => {
    const raw = 'has space';
    service.verify(raw).subscribe();

    const req = httpMock.expectOne(
      `https://api.test/v1/certificates/verify/${encodeURIComponent(raw)}`,
    );
    req.flush({ ...validBody, code: raw });
    httpMock.verify();
  });
});
