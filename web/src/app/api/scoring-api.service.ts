import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import {
  leaderboardQuerySchema,
  leaderboardResponseSchema,
  meBadgesResponseSchema,
  mePointsResponseSchema,
  meStatsResponseSchema,
  type LeaderboardQuery,
  type LeaderboardResponse,
  type MeBadgesQuery,
  type MeBadgesResponse,
  type MePointsQuery,
  type MePointsResponse,
  type MeStatsResponse,
} from '@knowhub/contracts';
import { type I18nLocale } from '@knowhub/i18n';
import { map, Observable } from 'rxjs';

import { KNOWHUB_API_BASE_URL } from '../auth/knowhub-api-url';
import { buildQueryParams } from './build-query-params';

const AUTH_HTTP = { withCredentials: true } as const;

/**
 * `docs/05-API.md` § Scoring and gamification — the caller's own points, badges and
 * rank, plus the public leaderboard. Every response is parsed with the contract schema
 * from `@knowhub/contracts`; this service declares no shape of its own.
 */
@Injectable({ providedIn: 'root' })
export class ScoringApiService {
  private readonly http = inject(HttpClient);
  private readonly apiBase = inject(KNOWHUB_API_BASE_URL);

  /** `GET /me/stats` — points, rank (nullable), streaks and counts, unwrapped. */
  meStats(): Observable<MeStatsResponse> {
    const url = `${this.apiBase}/v1/me/stats`;
    return this.http
      .get<unknown>(url, AUTH_HTTP)
      .pipe(map((raw) => meStatsResponseSchema.parse(raw)));
  }

  /** `GET /me/points` — the caller's `point_events` ledger, cursor-paginated. */
  mePoints(query: MePointsQuery = {}): Observable<MePointsResponse> {
    const params = buildQueryParams(query);
    const url = `${this.apiBase}/v1/me/points`;
    return this.http
      .get<unknown>(url, { ...AUTH_HTTP, params })
      .pipe(map((raw) => mePointsResponseSchema.parse(raw)));
  }

  /**
   * `GET /me/badges` — earned badges, cursor-paginated. `name`/`description` resolve to
   * `locale`, same `Accept-Language` convention as every other localized read.
   */
  meBadges(query: MeBadgesQuery, locale: I18nLocale): Observable<MeBadgesResponse> {
    const params = buildQueryParams(query);
    const url = `${this.apiBase}/v1/me/badges`;
    return this.http
      .get<unknown>(url, { ...AUTH_HTTP, params, headers: { 'Accept-Language': locale } })
      .pipe(map((raw) => meBadgesResponseSchema.parse(raw)));
  }

  /**
   * `GET /leaderboard` — public, cursor-paginated. `query` is a discriminated union on
   * `scope` (`packages/contracts` `leaderboardQuerySchema`, `strictObject` per arm) — the
   * caller must construct it explicitly (`leaderboardQueryFromParamMap`), never spread a
   * raw query object, or an unrelated query param 400s the whole request.
   */
  leaderboard(query: LeaderboardQuery): Observable<LeaderboardResponse> {
    const parsed = leaderboardQuerySchema.parse(query);
    const params = buildQueryParams(parsed);
    const url = `${this.apiBase}/v1/leaderboard`;
    return this.http
      .get<unknown>(url, { params })
      .pipe(map((raw) => leaderboardResponseSchema.parse(raw)));
  }
}
