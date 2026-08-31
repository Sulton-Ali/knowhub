import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import type { CategoryTreeNode } from '@knowhub/contracts';
import { type I18nLocale } from '@knowhub/i18n';
import { combineLatest, distinctUntilChanged, map, startWith, switchMap, tap } from 'rxjs';

import { TaxonomyApiService } from '../../api/taxonomy-api.service';
import { LangQueryParamsPipe } from '../../i18n/lang-query-params.pipe';
import { buildPathHreflangAlternates, buildPublicPathUrl } from '../../seo/build-public-path-seo';
import { localeFromLangQuery } from '../../seo/locale-from-query';
import { PageSeoService } from '../../seo/page-seo.service';
import { KNOWHUB_PUBLIC_ORIGIN } from '../../seo/public-origin';
import { recoverLoadError } from '../content/load-stream';
import { CategoryTreeNodeComponent } from './category-tree-node.component';

@Component({
  selector: 'app-categories-browser',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, TranslocoPipe, LangQueryParamsPipe, CategoryTreeNodeComponent],
  template: `
    <nav class="mb-6 text-sm">
      <a
        routerLink="/"
        [queryParams]="null | langQueryParams"
        class="font-medium text-muted hover:text-ink"
      >
        {{ 'common.backHome' | transloco }}
      </a>
    </nav>

    <header class="mb-8 space-y-2">
      <h1 class="text-3xl font-semibold tracking-tight text-ink">
        {{ 'categories.title' | transloco }}
      </h1>
      <p class="text-muted">{{ 'categories.subtitle' | transloco }}</p>
    </header>

    @if (loading()) {
      <p class="text-sm text-muted">{{ 'content.loading' | transloco }}</p>
    } @else if (errorCode()) {
      <p
        class="rounded-card border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900"
        data-testid="categories-browser-error"
      >
        {{ errorMessageKey() | transloco }}
      </p>
    } @else if (activeRoots().length === 0) {
      <div
        class="flex flex-col items-center gap-3 rounded-card border border-border bg-surface px-6 py-16 text-center shadow-card"
        data-testid="categories-browser-empty"
      >
        <div class="flex h-10 w-10 items-center justify-center rounded-full bg-accent-subtle">
          <svg
            width="20"
            height="20"
            viewBox="0 0 20 20"
            fill="none"
            stroke="currentColor"
            stroke-width="1.5"
            class="text-accent"
            aria-hidden="true"
          >
            <path d="M3 5.5h5l1.5 2h7.5v9a1 1 0 0 1-1 1h-12a1 1 0 0 1-1-1v-11Z" />
          </svg>
        </div>
        <p class="text-sm font-semibold text-ink">{{ 'categories.empty' | transloco }}</p>
        <p class="text-[13px] text-muted">{{ 'categories.emptyHint' | transloco }}</p>
      </div>
    } @else {
      <ul
        class="space-y-4 rounded-card border border-border bg-surface px-4 py-5 shadow-card"
        data-testid="categories-browser-list"
      >
        @for (node of activeRoots(); track node.id) {
          <app-category-tree-node [node]="node" />
        }
      </ul>
    }
  `,
})
export class CategoriesBrowserComponent {
  private readonly api = inject(TaxonomyApiService);
  private readonly transloco = inject(TranslocoService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly route = inject(ActivatedRoute);
  private readonly pageSeo = inject(PageSeoService);
  private readonly publicOrigin = inject(KNOWHUB_PUBLIC_ORIGIN);

  readonly loading = signal(true);
  readonly errorCode = signal<string | null>(null);
  readonly roots = signal<CategoryTreeNode[]>([]);

  readonly activeRoots = computed(() => this.roots().filter((node) => node.isActive));

  readonly errorMessageKey = computed(() => {
    const code = this.errorCode();
    return code ? `errors.${code}` : 'errors.INTERNAL_ERROR';
  });

  constructor() {
    const langQuery$ = this.route.queryParamMap.pipe(
      map((params) => localeFromLangQuery(params.get('lang'))),
      distinctUntilChanged(),
    );
    const locale$ = this.transloco.langChanges$.pipe(
      startWith(this.transloco.getActiveLang()),
      map((lang) => lang as I18nLocale),
      distinctUntilChanged(),
    );

    combineLatest([locale$, langQuery$])
      .pipe(
        tap(([, langQuery]) => {
          if (langQuery && langQuery !== this.transloco.getActiveLang()) {
            this.transloco.setActiveLang(langQuery);
          }
          this.loading.set(true);
          this.errorCode.set(null);
        }),
        switchMap(([uiLocale, langQuery]) => {
          const requestLocale = langQuery ?? uiLocale;
          this.applySeo(requestLocale);
          return recoverLoadError(this.api.listCategories(requestLocale), (code) => {
            this.roots.set([]);
            this.errorCode.set(code);
          });
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((response) => {
        if (response) {
          this.roots.set(response.data);
          this.errorCode.set(null);
        }
        this.loading.set(false);
      });
  }

  private applySeo(activeLocale: I18nLocale): void {
    const path = '/categories';
    this.pageSeo.applyStaticPageSeo({
      documentTitle: this.transloco.translate('categories.title'),
      description: this.transloco.translate('categories.subtitle'),
      canonicalUrl: buildPublicPathUrl(this.publicOrigin, path, activeLocale),
      hreflangAlternates: buildPathHreflangAlternates(this.publicOrigin, path),
    });
  }
}
