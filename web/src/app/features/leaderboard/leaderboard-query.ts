import type { ParamMap } from '@angular/router';
import {
  LEADERBOARD_PERIODS,
  type LeaderboardPeriod,
  type LeaderboardQuery,
} from '@knowhub/contracts';

import { optionalUuidQueryParam } from '../search/search-query';

const DEFAULT_PERIOD: LeaderboardPeriod = 'all_time';

function isLeaderboardPeriod(value: string | null): value is LeaderboardPeriod {
  return (LEADERBOARD_PERIODS as readonly string[]).includes(value ?? '');
}

/**
 * Builds the `/leaderboard` API query from the page's own URL query params
 * (`docs/05-API.md` § Scoring and gamification).
 *
 * `leaderboardQuerySchema` is a discriminated union of `strictObject`s — any query key
 * the URL happens to carry that is not one of `scope`/`scopeId`/`period` (a stray typo,
 * `lang`, anything) fails the WHOLE request with `400 VALIDATION_FAILED`, since a
 * `strictObject` rejects unknown keys. This function therefore reads the URL's
 * `ParamMap` field by field and returns a fresh object — it must never spread the
 * `ParamMap`, `URLSearchParams`, or the page's raw query string into the API query.
 *
 * `scope=category`/`teacher` need a `scopeId`; this app has no scope picker (MVP —
 * `docs/05-API.md` names no data source for one), so `scope`/`scopeId` are only ever set
 * by a deep link. A deep link naming `category`/`teacher` without a valid `scopeId` (or
 * naming neither) falls back to `scope=global` rather than sending a query the API would
 * 400 on.
 */
export function leaderboardQueryFromParamMap(params: ParamMap): LeaderboardQuery {
  const periodRaw = params.get('period');
  const period: LeaderboardPeriod = isLeaderboardPeriod(periodRaw) ? periodRaw : DEFAULT_PERIOD;

  const scopeRaw = params.get('scope');
  const scopeId = optionalUuidQueryParam(params.get('scopeId'));

  if ((scopeRaw === 'category' || scopeRaw === 'teacher') && scopeId) {
    return { scope: scopeRaw, scopeId, period };
  }
  return { scope: 'global', period };
}
