import { convertToParamMap } from '@angular/router';
import { describe, expect, it } from 'vitest';

import { leaderboardQueryFromParamMap } from './leaderboard-query';

const CATEGORY_ID = '01927f3e-1111-7c3a-9b1a-000000000001';

describe('leaderboardQueryFromParamMap', () => {
  it('defaults to scope=global, period=all_time with no query params at all', () => {
    const query = leaderboardQueryFromParamMap(convertToParamMap({}));

    expect(query).toEqual({ scope: 'global', period: 'all_time' });
  });

  it('reads a recognized period', () => {
    const query = leaderboardQueryFromParamMap(convertToParamMap({ period: 'weekly' }));

    expect(query).toEqual({ scope: 'global', period: 'weekly' });
  });

  it('falls back to all_time for an unrecognized period value', () => {
    const query = leaderboardQueryFromParamMap(convertToParamMap({ period: 'daily' }));

    expect(query).toEqual({ scope: 'global', period: 'all_time' });
  });

  it('honors a category deep link carrying a valid scopeId', () => {
    const query = leaderboardQueryFromParamMap(
      convertToParamMap({ scope: 'category', scopeId: CATEGORY_ID, period: 'monthly' }),
    );

    expect(query).toEqual({ scope: 'category', scopeId: CATEGORY_ID, period: 'monthly' });
  });

  it('honors a teacher deep link carrying a valid scopeId', () => {
    const query = leaderboardQueryFromParamMap(
      convertToParamMap({ scope: 'teacher', scopeId: CATEGORY_ID }),
    );

    expect(query).toEqual({ scope: 'teacher', scopeId: CATEGORY_ID, period: 'all_time' });
  });

  it('falls back to global when scope=category has no scopeId', () => {
    const query = leaderboardQueryFromParamMap(convertToParamMap({ scope: 'category' }));

    expect(query).toEqual({ scope: 'global', period: 'all_time' });
  });

  it('falls back to global when scopeId is not a valid uuid', () => {
    const query = leaderboardQueryFromParamMap(
      convertToParamMap({ scope: 'category', scopeId: 'not-a-uuid' }),
    );

    expect(query).toEqual({ scope: 'global', period: 'all_time' });
  });

  it('falls back to global for an unrecognized scope value', () => {
    const query = leaderboardQueryFromParamMap(
      convertToParamMap({ scope: 'planet', scopeId: CATEGORY_ID }),
    );

    expect(query).toEqual({ scope: 'global', period: 'all_time' });
  });

  /**
   * Mutation-proof pin: `leaderboardQuerySchema` is `strictObject` per scope arm, so ANY
   * unrecognized query key 400s the whole request. A regression that forwards the raw
   * `ParamMap`/query string wholesale — e.g. `Object.fromEntries(params.keys...)` — would
   * carry `lang` and `utm_source` straight into the API query. This test fails on that
   * regression: it asserts the exact key set the function is allowed to return, not just
   * that the recognized fields have the right values.
   */
  it('never forwards an unrecognized query param (e.g. lang, utm_source) into the API query', () => {
    const query = leaderboardQueryFromParamMap(
      convertToParamMap({
        period: 'weekly',
        lang: 'ru',
        utm_source: 'newsletter',
        foo: 'bar',
      }),
    );

    expect(Object.keys(query).sort()).toEqual(['period', 'scope']);
    expect(query).toEqual({ scope: 'global', period: 'weekly' });
  });
});
