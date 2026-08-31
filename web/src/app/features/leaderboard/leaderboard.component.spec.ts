import { HttpErrorResponse } from '@angular/common/http';
import { ApplicationInitStatus, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, Router } from '@angular/router';
import { RenderMode } from '@angular/ssr';
import type { LeaderboardQuery, LeaderboardResponse } from '@knowhub/contracts';
import { translations } from '@knowhub/i18n';
import { Subject, of, throwError, type Observable } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { serverRoutes } from '../../app.routes.server';
import { routes } from '../../app.routes';
import { ScoringApiService } from '../../api/scoring-api.service';
import { provideKnowhubI18n } from '../../i18n/provide-knowhub-i18n';
import { LeaderboardComponent } from './leaderboard.component';

const t = translations.uz;

function page(
  rows: LeaderboardResponse['data'],
  meta: LeaderboardResponse['meta'] = { hasMore: false },
): LeaderboardResponse {
  return { data: rows, meta };
}

const ROW_A = {
  userId: '0192-a',
  displayName: 'Aziza Karimova',
  rank: 1,
  points: 100,
  computedAt: '2026-08-28T00:00:00.000Z',
};
const ROW_B = {
  userId: '0192-b',
  displayName: 'Bekzod Yusupov',
  rank: 2,
  points: 80,
  computedAt: '2026-08-28T00:00:00.000Z',
};

async function setup(options: {
  leaderboard?: ReturnType<typeof vi.fn>;
  queryParamMap?: Record<string, string>;
}) {
  const leaderboard = options.leaderboard ?? vi.fn(() => of(page([ROW_A])));
  const navigate = vi.fn(async () => true);
  const queryParamMap$ = new Subject<ReturnType<typeof convertToParamMap>>();

  await TestBed.configureTestingModule({
    imports: [LeaderboardComponent],
    providers: [
      provideZonelessChangeDetection(),
      ...provideKnowhubI18n(),
      {
        provide: ActivatedRoute,
        useValue: {
          queryParamMap: queryParamMap$.asObservable(),
          snapshot: { queryParamMap: convertToParamMap(options.queryParamMap ?? {}) },
        },
      },
      { provide: Router, useValue: { navigate } },
      { provide: ScoringApiService, useValue: { leaderboard } },
    ],
  }).compileComponents();
  await TestBed.inject(ApplicationInitStatus).donePromise;
  const fixture = TestBed.createComponent(LeaderboardComponent);
  fixture.detectChanges();
  queryParamMap$.next(convertToParamMap(options.queryParamMap ?? {}));
  await vi.waitFor(() => expect(fixture.componentInstance.loading()).toBe(false));
  fixture.detectChanges();
  return {
    fixture,
    component: fixture.componentInstance,
    host: fixture.nativeElement as HTMLElement,
    leaderboard,
    navigate,
  };
}

afterEach(() => {
  TestBed.resetTestingModule();
});

describe('LeaderboardComponent — rows', () => {
  it('renders rank, name and points for every row the API returns', async () => {
    const leaderboard = vi.fn(() => of(page([ROW_A, ROW_B])));
    const { host } = await setup({ leaderboard });

    const rows = host.querySelectorAll('[data-testid="leaderboard-row"]');
    expect(rows.length).toBe(2);
    expect(rows[0]?.querySelector('[data-testid="leaderboard-rank"]')?.textContent?.trim()).toBe(
      '1',
    );
    expect(rows[0]?.querySelector('[data-testid="leaderboard-name"]')?.textContent?.trim()).toBe(
      'Aziza Karimova',
    );
    expect(rows[1]?.querySelector('[data-testid="leaderboard-points"]')?.textContent?.trim()).toBe(
      '80',
    );
  });

  it('renders rank gaps exactly as the API returns them, never renumbered', async () => {
    const gapped = { ...ROW_B, rank: 3 };
    const leaderboard = vi.fn(() => of(page([ROW_A, gapped])));
    const { host } = await setup({ leaderboard });

    const ranks = host.querySelectorAll('[data-testid="leaderboard-rank"]');
    expect(ranks[0]?.textContent?.trim()).toBe('1');
    expect(ranks[1]?.textContent?.trim()).toBe('3');
  });

  it('shows a translated error, never the raw code, on a generic failure', async () => {
    const leaderboard = vi.fn(() =>
      throwError(
        () => new HttpErrorResponse({ status: 500, error: { error: { code: 'INTERNAL_ERROR' } } }),
      ),
    );
    const { host } = await setup({ leaderboard });

    expect(host.textContent).toContain(t.errors.INTERNAL_ERROR);
    expect(host.textContent).not.toContain('INTERNAL_ERROR');
    expect(host.querySelector('table')).toBeNull();
  });

  it('shows a real empty state, not a blank canvas, when no one has scored yet', async () => {
    const leaderboard = vi.fn(() => of(page([])));
    const { host } = await setup({ leaderboard });

    const empty = host.querySelector('[data-testid="leaderboard-empty"]');
    expect(empty).not.toBeNull();
    expect(empty?.querySelector('svg')).not.toBeNull();
    expect(empty?.textContent).toContain(t.leaderboard.empty);
    expect(empty?.textContent).toContain(t.leaderboard.emptyHint);
    expect(host.querySelector('table')).toBeNull();
  });

  it('handles a 429 gracefully with a translated message, not a crash', async () => {
    const leaderboard = vi.fn(() =>
      throwError(
        () => new HttpErrorResponse({ status: 429, error: { error: { code: 'RATE_LIMITED' } } }),
      ),
    );
    const { component, host } = await setup({ leaderboard });

    expect(component.errorCode()).toBe('RATE_LIMITED');
    expect(host.textContent).toContain(t.errors.RATE_LIMITED);
  });
});

describe('LeaderboardComponent — explicit query construction', () => {
  it('sends only scope/period to the API, defaulting to global/all_time with no query params', async () => {
    const leaderboard = vi.fn(() => of(page([ROW_A])));
    await setup({ leaderboard });

    expect(leaderboard).toHaveBeenCalledWith({ scope: 'global', period: 'all_time' });
  });

  it('honors a deep-linked category scope with a valid scopeId', async () => {
    const scopeId = '01927f3e-1111-7c3a-9b1a-000000000001';
    const leaderboard = vi.fn(() => of(page([ROW_A])));
    await setup({ leaderboard, queryParamMap: { scope: 'category', scopeId, period: 'weekly' } });

    expect(leaderboard).toHaveBeenCalledWith({ scope: 'category', scopeId, period: 'weekly' });
  });

  /**
   * Mutation-proof pin: `leaderboardQuerySchema` is `strictObject` per scope arm, so a
   * stray query param 400s the whole request. Forwarding the raw `ParamMap`/query string
   * wholesale into the API query — the mutation exercised while writing this component,
   * then reverted — fails this test, because it would carry `lang`/`utm_source`/`foo`
   * straight through instead of dropping them.
   */
  it('never forwards an unrecognized query param the URL happens to carry', async () => {
    const leaderboard = vi.fn<(query: LeaderboardQuery) => Observable<LeaderboardResponse>>(() =>
      of(page([ROW_A])),
    );
    await setup({
      leaderboard,
      // `lang: 'uz'` matches `provideKnowhubI18n()`'s default active lang deliberately —
      // a `lang` that actually differs from the active one makes the component call
      // `transloco.setActiveLang`, which re-fires this same pipeline a second time (an
      // orthogonal, pre-existing locale-sync detail this test is not about) and would
      // make the call-count assertion below flaky for a reason unrelated to param
      // forwarding.
      queryParamMap: { period: 'weekly', lang: 'uz', utm_source: 'newsletter', foo: 'bar' },
    });

    expect(leaderboard).toHaveBeenCalledTimes(1);
    const sentQuery = leaderboard.mock.calls[0]?.[0];
    expect(sentQuery && Object.keys(sentQuery).sort()).toEqual(['period', 'scope']);
    expect(sentQuery).toEqual({ scope: 'global', period: 'weekly' });
  });
});

describe('LeaderboardComponent — pagination', () => {
  it('walks a second page on load more, appending rather than replacing', async () => {
    const leaderboard = vi
      .fn()
      .mockReturnValueOnce(of(page([ROW_A], { hasMore: true, nextCursor: 'cursor-1' })))
      .mockReturnValueOnce(of(page([ROW_B], { hasMore: false })));
    const { fixture, component, host } = await setup({ leaderboard });

    expect(host.querySelectorAll('[data-testid="leaderboard-row"]').length).toBe(1);

    const loadMoreButton = host.querySelector<HTMLButtonElement>(
      '[data-testid="leaderboard-load-more"]',
    );
    expect(loadMoreButton).not.toBeNull();
    loadMoreButton?.click();
    await vi.waitFor(() => expect(component.rows().length).toBe(2));
    fixture.detectChanges();

    expect(host.querySelectorAll('[data-testid="leaderboard-row"]').length).toBe(2);
    expect(leaderboard).toHaveBeenCalledTimes(2);
    expect(leaderboard).toHaveBeenLastCalledWith({
      scope: 'global',
      period: 'all_time',
      cursor: 'cursor-1',
    });
  });
});

describe('the leaderboard route', () => {
  it('is registered and public', () => {
    const route = routes.find((r) => r.path === 'leaderboard');
    expect(route).toBeDefined();
    expect(route?.canActivate).toBeUndefined();
  });

  it('is server-rendered', () => {
    const entry = serverRoutes.find((r) => r.path === 'leaderboard');
    expect(entry?.renderMode).toBe(RenderMode.Server);
  });
});
