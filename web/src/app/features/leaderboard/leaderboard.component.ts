import { DecimalPipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import {
  LEADERBOARD_PERIODS,
  type LeaderboardEntry,
  type LeaderboardQuery,
} from '@knowhub/contracts';
import { type I18nLocale } from '@knowhub/i18n';
import { combineLatest, distinctUntilChanged, map, startWith, switchMap, take, tap } from 'rxjs';

import { ScoringApiService } from '../../api/scoring-api.service';
import { buildPathHreflangAlternates, buildPublicPathUrl } from '../../seo/build-public-path-seo';
import { localeFromLangQuery } from '../../seo/locale-from-query';
import { PageSeoService } from '../../seo/page-seo.service';
import { KNOWHUB_PUBLIC_ORIGIN } from '../../seo/public-origin';
import { recoverLoadError } from '../content/load-stream';
import { leaderboardQueryFromParamMap } from './leaderboard-query';

/**
 * `/leaderboard` (`docs/05-API.md` § Scoring and gamification) — public, SSR, cursor
 * pagination. `scope` has no picker in this MVP (owner-visible decision, see
 * `leaderboard-query.ts`): the period selector is the only interactive control, `scope`/
 * `scopeId` are deep-link-only and, when present and valid, are echoed back into the
 * heading and preserved across a period change.
 *
 * Rank gaps are expected (`docs/05-API.md`: only `user_profiles.status = 'active'` rows
 * are visible, filtered after ranks were computed) — rows render exactly the `rank` the
 * API returns, never renumbered client-side.
 */
@Component({
  selector: 'app-leaderboard',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, TranslocoPipe, DecimalPipe],
  template: `
    <header class="mb-8 space-y-2">
      <h1 class="text-3xl font-semibold tracking-tight text-ink">
        {{ 'leaderboard.heading.' + scopeKind() | transloco }}
      </h1>
    </header>

    <form class="mb-6 flex items-center gap-3" (ngSubmit)="applyFilters()">
      <label class="text-sm font-medium text-muted" for="leaderboard-period">
        {{ 'leaderboard.periodLabel' | transloco }}
      </label>
      <select
        id="leaderboard-period"
        name="period"
        class="rounded-control border border-border bg-surface px-3 py-2 text-sm text-ink"
        [(ngModel)]="draftPeriod"
        (ngModelChange)="applyFilters()"
      >
        @for (p of periods; track p) {
          <option [value]="p">{{ 'leaderboard.period.' + p | transloco }}</option>
        }
      </select>
    </form>

    @if (loading()) {
      <p class="text-sm text-muted">{{ 'content.loading' | transloco }}</p>
    } @else if (errorCode()) {
      <p class="rounded-control border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
        {{ errorMessageKey() | transloco }}
      </p>
    } @else if (rows().length === 0) {
      <div
        class="flex flex-col items-center gap-3 rounded-card border border-border bg-surface px-6 py-16 text-center"
        data-testid="leaderboard-empty"
      >
        <span
          class="flex h-12 w-12 items-center justify-center rounded-full border border-border text-faint"
          aria-hidden="true"
        >
          <svg width="22" height="22" viewBox="0 0 18 18" fill="none">
            <path
              d="M9 2 L11 6.5 L16 7 L12.5 10.5 L13.5 15.5 L9 13 L4.5 15.5 L5.5 10.5 L2 7 L7 6.5 Z"
              stroke="currentColor"
              stroke-width="1.5"
            />
          </svg>
        </span>
        <p class="text-sm font-semibold text-ink">{{ 'leaderboard.empty' | transloco }}</p>
        <p class="text-sm text-muted">{{ 'leaderboard.emptyHint' | transloco }}</p>
      </div>
    } @else {
      <table class="w-full divide-y divide-subtle rounded-card border border-border bg-surface">
        <thead>
          <tr class="text-left text-xs font-medium uppercase tracking-wide text-muted">
            <th class="px-4 py-3" scope="col">{{ 'leaderboard.rankHeader' | transloco }}</th>
            <th class="px-4 py-3" scope="col">{{ 'leaderboard.nameHeader' | transloco }}</th>
            <th class="px-4 py-3" scope="col">{{ 'leaderboard.pointsHeader' | transloco }}</th>
          </tr>
        </thead>
        <tbody class="divide-y divide-subtle">
          @for (row of rows(); track row.userId) {
            <tr data-testid="leaderboard-row">
              <td class="px-4 py-3 text-sm text-ink" data-testid="leaderboard-rank">
                {{ row.rank }}
              </td>
              <td class="px-4 py-3 text-sm text-ink" data-testid="leaderboard-name">
                {{ row.displayName }}
              </td>
              <td class="px-4 py-3 font-mono text-sm text-ink" data-testid="leaderboard-points">
                {{ row.points | number }}
              </td>
            </tr>
          }
        </tbody>
      </table>

      @if (hasMore()) {
        <div class="mt-6">
          <button
            type="button"
            class="rounded-control border border-border bg-surface px-4 py-2 text-sm font-medium text-muted hover:bg-page hover:text-ink disabled:opacity-50"
            data-testid="leaderboard-load-more"
            [disabled]="loadingMore()"
            (click)="loadMore()"
          >
            @if (loadingMore()) {
              {{ 'content.loading' | transloco }}
            } @else {
              {{ 'search.loadMore' | transloco }}
            }
          </button>
        </div>
      }
    }
  `,
})
export class LeaderboardComponent {
  private readonly api = inject(ScoringApiService);
  private readonly transloco = inject(TranslocoService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly pageSeo = inject(PageSeoService);
  private readonly publicOrigin = inject(KNOWHUB_PUBLIC_ORIGIN);

  readonly periods = LEADERBOARD_PERIODS;

  draftPeriod: (typeof LEADERBOARD_PERIODS)[number] = 'all_time';

  readonly loading = signal(true);
  readonly loadingMore = signal(false);
  readonly errorCode = signal<string | null>(null);
  readonly rows = signal<LeaderboardEntry[]>([]);
  readonly hasMore = signal(false);
  readonly nextCursor = signal<string | undefined>(undefined);
  readonly currentQuery = signal<LeaderboardQuery>({ scope: 'global', period: 'all_time' });

  readonly scopeKind = computed(() => this.currentQuery().scope);

  readonly errorMessageKey = computed(() => {
    const code = this.errorCode();
    return code ? `errors.${code}` : 'errors.INTERNAL_ERROR';
  });

  constructor() {
    const locale$ = this.transloco.langChanges$.pipe(
      startWith(this.transloco.getActiveLang()),
      map((lang) => lang as I18nLocale),
      distinctUntilChanged(),
    );

    // Deliberately a SINGLE subscription to `route.queryParamMap`, not one derived
    // `langQuery$` branch plus a second direct branch: `combineLatest` subscribes to its
    // sources in order, and two independent pipes off the same multicast source produce
    // TWO emissions for one navigation whenever both `lang` and another query param
    // change together — which `applyFilters()` below always does. The first of those two
    // emissions would carry the new `lang` but the STALE `paramMap`, sending a leaderboard
    // request built from the params as they were before the navigation.
    combineLatest([locale$, this.route.queryParamMap.pipe(distinctUntilChanged())])
      .pipe(
        tap(([, paramMap]) => {
          const langQuery = localeFromLangQuery(paramMap.get('lang'));
          if (langQuery && langQuery !== this.transloco.getActiveLang()) {
            this.transloco.setActiveLang(langQuery);
          }
          const query = leaderboardQueryFromParamMap(paramMap);
          this.draftPeriod = query.period;
          this.currentQuery.set(query);
          this.errorCode.set(null);
          this.loading.set(true);
          this.rows.set([]);
          this.hasMore.set(false);
          this.nextCursor.set(undefined);
        }),
        switchMap(([uiLocale, paramMap]) => {
          const langQuery = localeFromLangQuery(paramMap.get('lang'));
          const requestLocale = langQuery ?? uiLocale;
          this.applySeo(requestLocale);
          const query = leaderboardQueryFromParamMap(paramMap);
          return recoverLoadError(this.api.leaderboard(query), (code) => {
            this.rows.set([]);
            this.errorCode.set(code);
          });
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((response) => {
        if (response) {
          this.rows.set(response.data);
          this.hasMore.set(response.meta.hasMore);
          this.nextCursor.set(response.meta.nextCursor);
          this.errorCode.set(null);
        }
        this.loading.set(false);
        this.loadingMore.set(false);
      });
  }

  applyFilters(): void {
    const current = this.route.snapshot.queryParamMap;
    const queryParams: Record<string, string> = {
      lang: this.transloco.getActiveLang(),
      period: this.draftPeriod,
    };
    const scope = current.get('scope');
    const scopeId = current.get('scopeId');
    if (scope) {
      queryParams['scope'] = scope;
    }
    if (scopeId) {
      queryParams['scopeId'] = scopeId;
    }
    void this.router.navigate(['/leaderboard'], { queryParams });
  }

  loadMore(): void {
    const cursor = this.nextCursor();
    if (!cursor || this.loadingMore() || this.loading()) {
      return;
    }
    const query: LeaderboardQuery = { ...this.currentQuery(), cursor };
    this.loadingMore.set(true);
    this.errorCode.set(null);
    recoverLoadError(this.api.leaderboard(query), (code) => {
      this.errorCode.set(code);
    })
      .pipe(take(1), takeUntilDestroyed(this.destroyRef))
      .subscribe((response) => {
        if (response) {
          this.rows.update((prev) => [...prev, ...response.data]);
          this.hasMore.set(response.meta.hasMore);
          this.nextCursor.set(response.meta.nextCursor);
          this.errorCode.set(null);
        }
        this.loadingMore.set(false);
      });
  }

  private applySeo(activeLocale: I18nLocale): void {
    const path = '/leaderboard';
    this.pageSeo.applyStaticPageSeo({
      documentTitle: this.transloco.translate('leaderboard.heading.global'),
      description: null,
      canonicalUrl: buildPublicPathUrl(this.publicOrigin, path, activeLocale),
      hreflangAlternates: buildPathHreflangAlternates(this.publicOrigin, path),
    });
  }
}
