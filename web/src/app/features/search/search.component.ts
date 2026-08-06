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
import type { CategoriesResponse, TagsResponse, CategoryTreeNode, SearchResult, Tag } from '@knowhub/contracts';
import { LIBRARY_ITEM_TYPES, SEARCH_KINDS } from '@knowhub/contracts';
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

import { SearchApiService } from '../../api/search-api.service';
import { TaxonomyApiService } from '../../api/taxonomy-api.service';
import { LangQueryParamsPipe } from '../../i18n/lang-query-params.pipe';
import { buildPathHreflangAlternates, buildPublicPathUrl } from '../../seo/build-public-path-seo';
import { localeFromLangQuery } from '../../seo/locale-from-query';
import { PageSeoService } from '../../seo/page-seo.service';
import { KNOWHUB_PUBLIC_ORIGIN } from '../../seo/public-origin';
import { recoverLoadError } from '../content/load-stream';
import { SearchDegradedBannerComponent } from './search-degraded-banner.component';
import {
  flattenActiveCategories,
  isSearchQueryReady,
  searchQueryFromParamMap,
} from './search-query';

@Component({
  selector: 'app-search',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, RouterLink, TranslocoPipe, LangQueryParamsPipe, SearchDegradedBannerComponent],
  template: `
    <header class="mb-8 space-y-2">
      <h1 class="text-3xl font-semibold tracking-tight">{{ 'search.title' | transloco }}</h1>
      <p class="text-slate-600">{{ 'search.subtitle' | transloco }}</p>
    </header>

    <form class="mb-8 space-y-4" (ngSubmit)="submitSearch()">
      <div>
        <label class="sr-only" for="search-q">{{ 'search.queryLabel' | transloco }}</label>
        <input
          id="search-q"
          name="q"
          type="search"
          class="w-full rounded-lg border border-slate-300 px-4 py-2.5 text-base"
          [placeholder]="'search.queryPlaceholder' | transloco"
          [(ngModel)]="draftQuery"
          autocomplete="off"
        />
      </div>

      <fieldset class="grid gap-4 sm:grid-cols-3">
        <legend class="sr-only">{{ 'search.facetsLegend' | transloco }}</legend>
        <div>
          <label class="mb-1 block text-sm font-medium text-slate-700" for="search-type">
            {{ 'search.facetType' | transloco }}
          </label>
          <select
            id="search-type"
            name="type"
            class="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            [(ngModel)]="draftType"
          >
            <option value="">{{ 'search.facetTypeAll' | transloco }}</option>
            @for (kind of searchKinds; track kind) {
              <option [value]="kind">{{ searchKindLabelKey(kind) | transloco }}</option>
            }
          </select>
        </div>
        <div>
          <label class="mb-1 block text-sm font-medium text-slate-700" for="search-category">
            {{ 'search.facetCategory' | transloco }}
          </label>
          <select
            id="search-category"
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
        <div>
          <label class="mb-1 block text-sm font-medium text-slate-700" for="search-tag">
            {{ 'search.facetTag' | transloco }}
          </label>
          <select
            id="search-tag"
            name="tag"
            class="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            [(ngModel)]="draftTag"
          >
            <option value="">{{ 'search.facetAny' | transloco }}</option>
            @for (tagRow of tags(); track tagRow.id) {
              <option [value]="tagRow.slug">{{ tagRow.name }}</option>
            }
          </select>
        </div>
      </fieldset>

      <button
        type="submit"
        class="rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-slate-800"
      >
        {{ 'search.submit' | transloco }}
      </button>
    </form>

    @if (!hasSubmittedQuery()) {
      <p class="text-slate-600">{{ 'search.prompt' | transloco }}</p>
    } @else if (loading()) {
      <p class="text-slate-600">{{ 'content.loading' | transloco }}</p>
    } @else if (errorCode()) {
      <p class="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900">
        {{ errorMessageKey() | transloco }}
      </p>
    } @else {
      <app-search-degraded-banner [degraded]="degraded()" />

      @if (results().length === 0) {
        <p class="text-slate-600">{{ 'search.empty' | transloco }}</p>
      } @else {
        @if (totalHits() !== null) {
          <p class="mb-4 text-sm text-slate-600">
            {{ 'search.resultCount' | transloco: { count: totalHits() } }}
          </p>
        }
        <ul class="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white">
          @for (row of results(); track trackResult(row)) {
            <li class="px-4 py-5">
              @if (row.kind === 'content') {
                <a
                  [routerLink]="['/content', row.slug]"
                  [queryParams]="null | langQueryParams"
                  class="group block space-y-1"
                >
                  <p class="text-xs font-medium uppercase tracking-wide text-slate-500">
                    {{ contentTypeLabelKey(row.type) | transloco }}
                  </p>
                  <h2 class="text-lg font-semibold text-slate-900 group-hover:underline">
                    @if (row.highlight && !degraded()) {
                      <span [innerHTML]="row.highlight"></span>
                    } @else {
                      {{ row.title }}
                    }
                  </h2>
                  @if (row.summary) {
                    <p class="line-clamp-2 text-sm text-slate-600">{{ row.summary }}</p>
                  }
                </a>
              } @else {
                <a
                  [href]="row.url"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="group block space-y-1"
                >
                  <p class="text-xs font-medium uppercase tracking-wide text-slate-500">
                    {{ 'search.libraryResult' | transloco }} ·
                    {{ libraryTypeLabelKey(row.itemType) | transloco }}
                  </p>
                  <h2 class="text-lg font-semibold text-slate-900 group-hover:underline">
                    @if (row.highlight && !degraded()) {
                      <span [innerHTML]="row.highlight"></span>
                    } @else {
                      {{ row.title }}
                    }
                  </h2>
                  <p class="truncate text-sm text-slate-600">{{ row.url }}</p>
                </a>
              }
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
    }
  `,
})
export class SearchComponent {
  private readonly api = inject(SearchApiService);
  private readonly taxonomy = inject(TaxonomyApiService);
  private readonly transloco = inject(TranslocoService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly pageSeo = inject(PageSeoService);
  private readonly publicOrigin = inject(KNOWHUB_PUBLIC_ORIGIN);

  readonly searchKinds = SEARCH_KINDS;

  draftQuery = '';
  draftType = '';
  draftCategoryId = '';
  draftTag = '';

  readonly loading = signal(false);
  readonly loadingMore = signal(false);
  readonly errorCode = signal<string | null>(null);
  readonly results = signal<SearchResult[]>([]);
  readonly degraded = signal(false);
  readonly totalHits = signal<number | null>(null);
  readonly hasMore = signal(false);
  readonly nextCursor = signal<string | undefined>(undefined);
  readonly categoryTree = signal<CategoryTreeNode[]>([]);
  readonly tags = signal<Tag[]>([]);
  readonly submittedQuery = signal('');

  readonly flatCategories = computed(() => flattenActiveCategories(this.categoryTree()));

  readonly errorMessageKey = computed(() => {
    const code = this.errorCode();
    return code ? `errors.${code}` : 'errors.INTERNAL_ERROR';
  });

  readonly hasSubmittedQuery = computed(() => this.submittedQuery().length >= 1);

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
        tap(([uiLocale, langQuery]) => {
          if (langQuery && langQuery !== this.transloco.getActiveLang()) {
            this.transloco.setActiveLang(langQuery);
          }
        }),
        switchMap(([uiLocale, langQuery]) => {
          const requestLocale = langQuery ?? uiLocale;
          this.applySeo(requestLocale);
          const emptyCategories: CategoriesResponse = { data: [], meta: { hasMore: false } };
          const emptyTags: TagsResponse = { data: [], meta: { hasMore: false } };
          return combineLatest([
            this.taxonomy
              .listCategories(requestLocale)
              .pipe(catchError(() => of(emptyCategories))),
            this.taxonomy.listTags(requestLocale).pipe(catchError(() => of(emptyTags))),
          ]);
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe(([categories, tags]) => {
        this.categoryTree.set(categories.data);
        this.tags.set(tags.data);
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
          this.submittedQuery.set(paramMap.get('q')?.trim() ?? '');
          this.errorCode.set(null);
          this.loading.set(true);
          this.results.set([]);
          this.degraded.set(false);
          this.totalHits.set(null);
          this.hasMore.set(false);
          this.nextCursor.set(undefined);
        }),
        switchMap(([uiLocale, langQuery, paramMap]) => {
          const requestLocale = langQuery ?? uiLocale;
          const partial = searchQueryFromParamMap(paramMap);
          if (!isSearchQueryReady(partial)) {
            this.loading.set(false);
            return of(null);
          }
          const query = {
            q: partial.q,
            type: partial.type,
            categoryId: partial.categoryId,
            tag: partial.tag,
          };
          return recoverLoadError(this.api.search(query, requestLocale), (code) => {
            this.results.set([]);
            this.errorCode.set(code);
          });
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((response) => {
        if (response) {
          this.results.set(response.data);
          this.degraded.set(response.meta.degraded);
          this.totalHits.set(response.meta.totalHits);
          this.hasMore.set(response.meta.hasMore);
          this.nextCursor.set(response.meta.nextCursor);
          this.errorCode.set(null);
        }
        this.loading.set(false);
        this.loadingMore.set(false);
      });
  }

  submitSearch(): void {
    const q = this.draftQuery.trim();
    if (q.length < 1) {
      return;
    }
    const queryParams: Record<string, string> = { q };
    const lang = this.transloco.getActiveLang() as I18nLocale;
    queryParams['lang'] = lang;
    if (this.draftType) {
      queryParams['type'] = this.draftType;
    }
    if (this.draftCategoryId) {
      queryParams['categoryId'] = this.draftCategoryId;
    }
    if (this.draftTag) {
      queryParams['tag'] = this.draftTag;
    }
    void this.router.navigate(['/search'], { queryParams });
  }

  loadMore(): void {
    const cursor = this.nextCursor();
    if (!cursor || this.loadingMore() || this.loading()) {
      return;
    }
    const paramMap = this.route.snapshot.queryParamMap;
    const partial = searchQueryFromParamMap(paramMap);
    if (!isSearchQueryReady(partial)) {
      return;
    }
    const requestLocale = this.requestLocaleFromRoute();
    const query = {
      q: partial.q,
      type: partial.type,
      categoryId: partial.categoryId,
      tag: partial.tag,
      cursor,
    };
    this.loadingMore.set(true);
    this.errorCode.set(null);
    recoverLoadError(this.api.search(query, requestLocale), (code) => {
      this.errorCode.set(code);
    })
      .pipe(take(1), takeUntilDestroyed(this.destroyRef))
      .subscribe((response) => {
        if (response) {
          this.results.update((prev) => [...prev, ...response.data]);
          this.degraded.set(response.meta.degraded);
          this.totalHits.set(response.meta.totalHits);
          this.hasMore.set(response.meta.hasMore);
          this.nextCursor.set(response.meta.nextCursor);
          this.errorCode.set(null);
        }
        this.loadingMore.set(false);
      });
  }

  trackResult(row: SearchResult): string {
    return `${row.kind}-${row.id}`;
  }

  searchKindLabelKey(kind: (typeof SEARCH_KINDS)[number]): string {
    return kind === 'content' ? 'search.kindContent' : 'search.kindLibrary';
  }

  contentTypeLabelKey(type: string): string {
    if (type === 'video') {
      return 'content.typeVideo';
    }
    if (type === 'gallery') {
      return 'content.typeGallery';
    }
    return 'content.typePost';
  }

  libraryTypeLabelKey(itemType: (typeof LIBRARY_ITEM_TYPES)[number]): string {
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
    const partial = searchQueryFromParamMap(paramMap);
    this.draftQuery = partial.q;
    this.draftType = partial.type ?? '';
    this.draftCategoryId = partial.categoryId ?? '';
    this.draftTag = partial.tag ?? '';
  }

  private applySeo(activeLocale: I18nLocale): void {
    const path = '/search';
    this.pageSeo.applyStaticPageSeo({
      documentTitle: this.transloco.translate('search.title'),
      description: this.transloco.translate('search.subtitle'),
      canonicalUrl: buildPublicPathUrl(this.publicOrigin, path, activeLocale),
      hreflangAlternates: buildPathHreflangAlternates(this.publicOrigin, path),
    });
  }
}
