import { HttpClient, HttpParams } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import {
  adminUserSchema,
  adminUsersResponseSchema,
  grantUserRoleRequestSchema,
  revokeUserRoleQuerySchema,
  type AdminUser,
  type AdminUsersQuery,
  type AdminUsersResponse,
  type UserRole,
} from '@knowhub/contracts';
import { map, Observable } from 'rxjs';

import { KNOWHUB_API_BASE_URL } from '../auth/knowhub-api-url';

const AUTH_HTTP = { withCredentials: true } as const;

/**
 * `GET /admin/users`, `POST /admin/users/{id}/roles` (grant) and
 * `DELETE /admin/users/{id}/roles?role=` (revoke) — super_admin only
 * (docs/05-API.md § Moderation (admin panel) — Role management).
 *
 * Both grant and revoke respond with the target's updated `adminUserSchema` row per the
 * contract's own comments (`packages/contracts/src/admin.ts`) — parsed directly, not a
 * flagged guess like the teacher-applications/reports "decide"/"resolve" responses.
 */
@Injectable({ providedIn: 'root' })
export class AdminUsersApiService {
  private readonly http = inject(HttpClient);
  private readonly apiBase = inject(KNOWHUB_API_BASE_URL);

  getUsers(query: AdminUsersQuery = {}): Observable<AdminUsersResponse> {
    let params = new HttpParams();
    if (query.role !== undefined) {
      params = params.set('role', query.role);
    }
    if (query.status !== undefined) {
      params = params.set('status', query.status);
    }
    if (query.q !== undefined) {
      params = params.set('q', query.q);
    }
    if (query.limit !== undefined) {
      params = params.set('limit', String(query.limit));
    }
    if (query.cursor !== undefined) {
      params = params.set('cursor', query.cursor);
    }
    return this.http
      .get<unknown>(`${this.apiBase}/v1/admin/users`, { ...AUTH_HTTP, params })
      .pipe(map((raw) => adminUsersResponseSchema.parse(raw)));
  }

  grantRole(userId: string, role: UserRole): Observable<AdminUser> {
    const body = grantUserRoleRequestSchema.parse({ role });
    const url = `${this.apiBase}/v1/admin/users/${encodeURIComponent(userId)}/roles`;
    return this.http
      .post<unknown>(url, body, AUTH_HTTP)
      .pipe(map((raw) => adminUserSchema.parse(raw)));
  }

  revokeRole(userId: string, role: UserRole): Observable<AdminUser> {
    const query = revokeUserRoleQuerySchema.parse({ role });
    const params = new HttpParams().set('role', query.role);
    const url = `${this.apiBase}/v1/admin/users/${encodeURIComponent(userId)}/roles`;
    return this.http
      .delete<unknown>(url, { ...AUTH_HTTP, params })
      .pipe(map((raw) => adminUserSchema.parse(raw)));
  }
}
