import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import {
  verifyCertificateResponseSchema,
  type VerifyCertificateResponse,
} from '@knowhub/contracts';
import { map, Observable } from 'rxjs';

import { KNOWHUB_API_BASE_URL } from '../auth/knowhub-api-url';

/**
 * `GET /certificates/verify/{code}` (`docs/05-API.md` § Certificates) — public,
 * unauthenticated, rate-limited 60/min per IP. No session cookie, no `Accept-Language`:
 * every field is a `*_snapshot` plain string, not locale-resolved content.
 */
@Injectable({ providedIn: 'root' })
export class CertificatesApiService {
  private readonly http = inject(HttpClient);
  private readonly apiBase = inject(KNOWHUB_API_BASE_URL);

  verify(code: string): Observable<VerifyCertificateResponse> {
    const url = `${this.apiBase}/v1/certificates/verify/${encodeURIComponent(code)}`;
    return this.http
      .get<unknown>(url)
      .pipe(map((raw) => verifyCertificateResponseSchema.parse(raw)));
  }
}
