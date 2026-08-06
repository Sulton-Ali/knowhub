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
import { libraryListQueryFromParamMap, LIBRARY_ITEM_TYPES as itemTypes } from './library-list-query';

@Component({
  selector: 'app-library-list',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    FormsModule,
    RouterLink,
    TranslocoPipe,
    LangQueryParamsPipe,
    TranslationFallbackBannerComponent,
  ],
  template: `
    <header class="mb-8 space-y-2">
      <h1 class="text-3xl font-semibold tracking-tight">{{ 'library.listTitle' | transloco }}</h1>
      <p class="text-slate-600">{{ 'library.listSubtitle' | transloco }}</p>
    </header>

    <form class="mb-8 grid gap-4 sm:grid-cols-3" (ngSubmit)="applyFilters()">
      <div class="sm:col-span-3">
        <label class="sr-only" for="library-q">{{ 'library.filterQuery' | transloco }}</label>
        <input
          id="library-q"
          name="q"
          type="search"
          class="w-full rounded-lg border border-slate-300 px-4 py-2.5 text-base"
          [placeholder]="'library.filterQueryPlaceholder' | transloco"
          [(ngModel)]="draftQ"
        />
      </div>
      <div>
        <label class="mb-1 block text-sm font-medium text-slate-700" for="library-type">
          {{ 'library.filterType' | transloco }}
        </label>
        <select
          id="library-type"
          name="itemType"
          class="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          [(ngModel)]="draftItemType"
        >
          <option value="">{{ 'search.facetAny' | transloco }}</option>
          @for (t of libraryItemTypes; track t) {
            <option [value]="t">{{ itemTypeLabelKey(t) | transloco }}</option>
          }
        </select>
      </div>
      <div class="sm:col-span-2">
        <label class="mb-1 block text-sm font-medium text-slate-700" for="library-category">
          {{ 'library.filterCategory' | transloco }}
        </label>
        <select
          id="library-category"
          name="categoryId"
          class="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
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
          class="rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-slate-800"
        >
          {{ 'library.applyFilters' | transloco }}
        </button>
      </div>
    </form>

    @if (loading()) {
      <p class="text-slate-600">{{ 'content.loading' | transloco }}</p>
    } @else if (errorCode()) {
      <p class="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900">
        {{ errorMessageKey() | transloco }}
      </p>
    } @else if (items().length === 0) {
      <p class="text-slate-600">{{ 'library.empty' | transloco }}</p>
    } @else {
      <ul class="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white">
        @for (row of items(); track row.id) {
          <li class="px-4 py-5">
            @if (row.translationFallback) {
              <app-translation-fallback-banner [translationFallback]="true" />
            }
            <a
              [routerLink]="['/library', row.id]"
              [queryParams]="null | langQueryParams"
              class="group block space-y-1"
            >
              <p class="text-xs font-medium uppercase tracking-wide text-slate-500">
                {{ itemTypeLabelKey(row.itemType) | transloco }}
              </p>
              <h2 class="text-lg font-semibold text-slate-900 group-hover:underline">
                {{ row.title }}
              </h2>
              <p class="line-clamp-2 text-sm text-slate-600">{{ row.description }}</p>
            </a>
          </li>
        }
      </ul>

      @if (hasMore()) {
        <div class="mt-6">
          <button
            type="button"
            class="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50"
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

    combineLatest([
      locale$,
      langQuery$,
      this.route.queryParamMap.pipe(distinctUntilChanged()),
    ])
      .pipe(
        tap(([uiLocale, langQuery, paramMap]) => {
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
