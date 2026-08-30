import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { adminStatsResponseSchema, type AdminStatsResponse } from '@knowhub/contracts';
import { map, Observable } from 'rxjs';

import { KNOWHUB_API_BASE_URL } from '../auth/knowhub-api-url';

const AUTH_HTTP = { withCredentials: true } as const;

/**
 * `GET /admin/stats` — the platform dashboard (docs/05-API.md § Moderation (admin
 * panel); `packages/contracts/src/admin.ts`'s `adminStatsResponseSchema` header comment
 * for the exact per-field derivation). Moderator-only, every field computed at request
 * time — there is nothing to cache client-side either, so this service is a single
 * stateless read with no store, unlike the cursor-paginated lists elsewhere in this app.
 */
@Injectable({ providedIn: 'root' })
export class DashboardApiService {
  private readonly http = inject(HttpClient);
  private readonly apiBase = inject(KNOWHUB_API_BASE_URL);

  getStats(): Observable<AdminStatsResponse> {
    return this.http
      .get<unknown>(`${this.apiBase}/v1/admin/stats`, AUTH_HTTP)
      .pipe(map((raw) => adminStatsResponseSchema.parse(raw)));
  }
}
