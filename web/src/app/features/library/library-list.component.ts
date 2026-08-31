import { DatePipe } from '@angular/common';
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
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import type { CategoryTreeNode, LibraryListItem } from '@knowhub/contracts';
import { LIBRARY_ITEM_TYPES } from '@knowhub/contracts';
import { type I18nLocale } from '@knowhub/i18n';
import {
  catchError,
  combineLatest,
  distinctUntilChanged,
  map,
  of,
  startWith,
  switchMap,
  take,
  tap,
} from 'rxjs';

import { LibraryApiService } from '../../api/library-api.service';
import { TaxonomyApiService } from '../../api/taxonomy-api.service';
import { LangQueryParamsPipe } from '../../i18n/lang-query-params.pipe';
import { buildPathHreflangAlternates, buildPublicPathUrl } from '../../seo/build-public-path-seo';
import { localeFromLangQuery } from '../../seo/locale-from-query';
import { PageSeoService } from '../../seo/page-seo.service';
import { KNOWHUB_PUBLIC_ORIGIN } from '../../seo/public-origin';
import { TranslationFallbackBannerComponent } from '../content/translation-fallback-banner.component';
import { recoverLoadError } from '../content/load-stream';
import { flattenActiveCategories } from '../search/search-query';
import {
  libraryListQueryFromParamMap,
  LIBRARY_ITEM_TYPES as itemTypes,
} from './library-list-query';

@Component({
  selector: 'app-library-list',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    FormsModule,
    RouterLink,
    TranslocoPipe,
    DatePipe,
    LangQueryParamsPipe,
    TranslationFallbackBannerComponent,
  ],
  template: `
    <header class="mb-8 space-y-2">
      <h1 class="text-3xl font-semibold tracking-tight text-ink">
        {{ 'library.listTitle' | transloco }}
      </h1>
      <p class="text-muted">{{ 'library.listSubtitle' | transloco }}</p>
    </header>

    <form
      class="mb-8 grid gap-4 rounded-card border border-border bg-surface p-5 shadow-card sm:grid-cols-3"
      (ngSubmit)="applyFilters()"
    >
      <div class="sm:col-span-3">
        <label class="sr-only" for="library-q">{{ 'library.filterQuery' | transloco }}</label>
        <input
          id="library-q"
          name="q"
          type="search"
          class="w-full rounded-control border border-border px-4 py-2.5 text-base text-ink focus:border-accent focus:outline-none"
          [placeholder]="'library.filterQueryPlaceholder' | transloco"
          [(ngModel)]="draftQ"
        />
      </div>
      <div>
        <label class="mb-1.5 block text-sm font-medium text-ink" for="library-type">
          {{ 'library.filterType' | transloco }}
        </label>
        <select
          id="library-type"
          name="itemType"
          class="w-full rounded-control border border-border px-3 py-2 text-sm text-ink focus:border-accent focus:outline-none"
          [(ngModel)]="draftItemType"
        >
          <option value="">{{ 'search.facetAny' | transloco }}</option>
          @for (t of libraryItemTypes; track t) {
            <option [value]="t">{{ itemTypeLabelKey(t) | transloco }}</option>
          }
        </select>
      </div>
      <div class="sm:col-span-2">
        <label class="mb-1.5 block text-sm font-medium text-ink" for="library-category">
          {{ 'library.filterCategory' | transloco }}
        </label>
        <select
          id="library-category"
          name="categoryId"
          class="w-full rounded-control border border-border px-3 py-2 text-sm text-ink focus:border-accent focus:outline-none"
          [(ngModel)]="draftCategoryId"
        >
          <option value="">{{ 'search.facetAny' | transloco }}</option>
          @for (cat of flatCategories(); track cat.id) {
            <option [value]="cat.id">{{ categoryOptionLabel(cat) }}</option>
          }
        </select>
      </div>
      <div class="sm:col-span-3">
        <button
          type="submit"
          class="inline-flex h-9 items-center rounded-control bg-accent px-4 text-sm font-medium text-white hover:bg-accent-hover"
        >
          {{ 'library.applyFilters' | transloco }}
        </button>
      </div>
    </form>

    @if (loading()) {
      <p class="text-sm text-muted">{{ 'content.loading' | transloco }}</p>
    } @else if (errorCode()) {
      <p
        class="rounded-card border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900"
        data-testid="library-list-error"
      >
        {{ errorMessageKey() | transloco }}
      </p>
    } @else if (items().length === 0) {
      <div
        class="flex flex-col items-center gap-3 rounded-card border border-border bg-surface px-6 py-16 text-center shadow-card"
        data-testid="library-list-empty"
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
            <path
              d="M4 4.5A1.5 1.5 0 0 1 5.5 3h9A1.5 1.5 0 0 1 16 4.5v11a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 4 15.5Z"
            />
            <path d="M7 7.5h6M7 10.5h6M7 13.5h3" />
          </svg>
        </div>
        <p class="text-sm font-semibold text-ink">{{ 'library.empty' | transloco }}</p>
        <p class="text-[13px] text-muted">{{ 'library.emptyHint' | transloco }}</p>
      </div>
    } @else {
      <div class="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3" data-testid="library-list">
        @for (row of items(); track row.id) {
          <div
            class="flex flex-col overflow-hidden rounded-card border border-border bg-surface shadow-card"
            data-testid="library-list-card"
          >
            @if (row.translationFallback) {
              <div class="px-4 pt-4">
                <app-translation-fallback-banner [translationFallback]="true" />
              </div>
            }
            <a
              [routerLink]="['/library', row.id]"
              [queryParams]="null | langQueryParams"
              class="group flex flex-1 flex-col"
            >
              <div class="flex h-[150px] w-full items-center justify-center bg-subtle">
                <svg
                  width="36"
                  height="36"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.3"
                  class="text-accent-hover"
                  aria-hidden="true"
                >
                  <path d="M7 3.5h7l4 4v13a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1v-16a1 1 0 0 1 1-1Z"></path>
                  <path d="M14 3.5v4h4"></path>
                  <path d="M9 12.5h6M9 15.5h6M9 9.5h2"></path>
                </svg>
              </div>
              <div class="flex flex-1 flex-col gap-2 p-4">
                <span class="text-[11px] font-semibold tracking-wider text-faint uppercase">
                  {{ itemTypeLabelKey(row.itemType) | transloco }}
                </span>
                <h2 class="text-[15px] leading-snug font-semibold text-ink group-hover:text-accent">
                  {{ row.title }}
                </h2>
                <p class="line-clamp-2 text-[13px] text-muted">{{ row.description }}</p>
                <p class="mt-auto text-[13px] text-muted">
                  {{ row.createdAt | date: 'mediumDate' }}
                </p>
              </div>
            </a>
          </div>
        }
      </div>

      @if (hasMore()) {
        <div class="mt-6 flex justify-center">
          <button
            type="button"
            class="inline-flex h-9 items-center rounded-control border border-border bg-surface px-4 text-sm font-medium text-ink shadow-card hover:border-accent disabled:opacity-50"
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
export class LibraryListComponent {
  private readonly api = inject(LibraryApiService);
  private readonly taxonomy = inject(TaxonomyApiService);
  private readonly transloco = inject(TranslocoService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly pageSeo = inject(PageSeoService);
  private readonly publicOrigin = inject(KNOWHUB_PUBLIC_ORIGIN);

  readonly libraryItemTypes = itemTypes;

  draftQ = '';
  draftItemType = '';
  draftCategoryId = '';

  readonly loading = signal(true);
  readonly loadingMore = signal(false);
  readonly errorCode = signal<string | null>(null);
  readonly items = signal<LibraryListItem[]>([]);
  readonly hasMore = signal(false);
  readonly nextCursor = signal<string | undefined>(undefined);
  readonly categoryTree = signal<CategoryTreeNode[]>([]);

  readonly flatCategories = computed(() => flattenActiveCategories(this.categoryTree()));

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
        switchMap(([uiLocale, langQuery]) => {
          const requestLocale = langQuery ?? uiLocale;
          return this.taxonomy
            .listCategories(requestLocale)
            .pipe(catchError(() => of({ data: [], meta: { hasMore: false } })));
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((response) => {
        this.categoryTree.set(response.data);
      });

    combineLatest([locale$, langQuery$, this.route.queryParamMap.pipe(distinctUntilChanged())])
      .pipe(
        tap(([, langQuery, paramMap]) => {
          if (langQuery && langQuery !== this.transloco.getActiveLang()) {
            this.transloco.setActiveLang(langQuery);
          }
          this.syncDraftFromParams(paramMap);
          this.errorCode.set(null);
          this.loading.set(true);
          this.items.set([]);
          this.hasMore.set(false);
          this.nextCursor.set(undefined);
        }),
        switchMap(([uiLocale, langQuery, paramMap]) => {
          const requestLocale = langQuery ?? uiLocale;
          this.applySeo(requestLocale);
          const query = libraryListQueryFromParamMap(paramMap);
          return recoverLoadError(this.api.list(query, requestLocale), (code) => {
            this.items.set([]);
            this.errorCode.set(code);
          });
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((response) => {
        if (response) {
          this.items.set(response.data);
          this.hasMore.set(response.meta.hasMore);
          this.nextCursor.set(response.meta.nextCursor);
          this.errorCode.set(null);
        }
        this.loading.set(false);
        this.loadingMore.set(false);
      });
  }

  applyFilters(): void {
    const queryParams: Record<string, string> = {
      lang: this.transloco.getActiveLang(),
    };
    const q = this.draftQ.trim();
    if (q) {
      queryParams['q'] = q;
    }
    if (this.draftItemType) {
      queryParams['itemType'] = this.draftItemType;
    }
    if (this.draftCategoryId) {
      queryParams['categoryId'] = this.draftCategoryId;
    }
    void this.router.navigate(['/library'], { queryParams });
  }

  loadMore(): void {
    const cursor = this.nextCursor();
    if (!cursor || this.loadingMore() || this.loading()) {
      return;
    }
    const paramMap = this.route.snapshot.queryParamMap;
    const base = libraryListQueryFromParamMap(paramMap);
    const requestLocale = this.requestLocaleFromRoute();
    this.loadingMore.set(true);
    this.errorCode.set(null);
    recoverLoadError(this.api.list({ ...base, cursor }, requestLocale), (code) => {
      this.errorCode.set(code);
    })
      .pipe(take(1), takeUntilDestroyed(this.destroyRef))
      .subscribe((response) => {
        if (response) {
          this.items.update((prev) => [...prev, ...response.data]);
          this.hasMore.set(response.meta.hasMore);
          this.nextCursor.set(response.meta.nextCursor);
          this.errorCode.set(null);
        }
        this.loadingMore.set(false);
      });
  }

  itemTypeLabelKey(itemType: (typeof LIBRARY_ITEM_TYPES)[number]): string {
    return `library.itemType.${itemType}`;
  }

  categoryOptionLabel(cat: CategoryTreeNode): string {
    const indent = cat.depth > 0 ? `${'—'.repeat(cat.depth)} ` : '';
    return `${indent}${cat.name}`;
  }

  private requestLocaleFromRoute(): I18nLocale {
    const langQuery = localeFromLangQuery(this.route.snapshot.queryParamMap.get('lang'));
    return langQuery ?? (this.transloco.getActiveLang() as I18nLocale);
  }

  private syncDraftFromParams(paramMap: import('@angular/router').ParamMap): void {
    const query = libraryListQueryFromParamMap(paramMap);
    this.draftQ = query.q ?? '';
    this.draftItemType = query.itemType ?? '';
    this.draftCategoryId = query.categoryId ?? '';
  }

  private applySeo(activeLocale: I18nLocale): void {
    const path = '/library';
    this.pageSeo.applyStaticPageSeo({
      documentTitle: this.transloco.translate('library.listTitle'),
      description: this.transloco.translate('library.listSubtitle'),
      canonicalUrl: buildPublicPathUrl(this.publicOrigin, path, activeLocale),
      hreflangAlternates: buildPathHreflangAlternates(this.publicOrigin, path),
    });
  }
}
