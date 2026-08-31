import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { meRolesResponseSchema, type MeRolesResponse } from '@knowhub/contracts';
import { map, Observable } from 'rxjs';

import { KNOWHUB_API_BASE_URL } from './knowhub-api-url';

const AUTH_HTTP = { withCredentials: true } as const;

/**
 * `GET /me/roles` (docs/05-API.md § Moderation (admin panel), owner ruling R1,
 * 2026-08-31) — the caller's own `user_roles` values. Single stateless read, same shape
 * as `DashboardApiService`; `RolesService` is the stateful wrapper that caches this per
 * session.
 */
@Injectable({ providedIn: 'root' })
export class RolesApiService {
  private readonly http = inject(HttpClient);
  private readonly apiBase = inject(KNOWHUB_API_BASE_URL);

  getMine(): Observable<MeRolesResponse> {
    return this.http
      .get<unknown>(`${this.apiBase}/v1/me/roles`, AUTH_HTTP)
      .pipe(map((raw) => meRolesResponseSchema.parse(raw)));
  }
}
