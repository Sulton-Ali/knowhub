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
import { ActivatedRoute, RouterLink } from '@angular/router';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import type { LibraryDetailResponse } from '@knowhub/contracts';
import { LIBRARY_ITEM_TYPES } from '@knowhub/contracts';
import { type I18nLocale } from '@knowhub/i18n';
import { combineLatest, distinctUntilChanged, map, of, startWith, switchMap, tap } from 'rxjs';

import { LibraryApiService } from '../../api/library-api.service';
import { LangQueryParamsPipe } from '../../i18n/lang-query-params.pipe';
import { buildPathHreflangAlternates, buildPublicPathUrl } from '../../seo/build-public-path-seo';
import { localeFromLangQuery } from '../../seo/locale-from-query';
import { PageSeoService } from '../../seo/page-seo.service';
import { KNOWHUB_PUBLIC_ORIGIN } from '../../seo/public-origin';
import { TranslationFallbackBannerComponent } from '../content/translation-fallback-banner.component';
import { recoverLoadError } from '../content/load-stream';
import { ReportButtonComponent } from '../reports/report-button.component';

@Component({
  selector: 'app-library-detail',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    TranslocoPipe,
    DatePipe,
    LangQueryParamsPipe,
    TranslationFallbackBannerComponent,
    ReportButtonComponent,
  ],
  template: `
    <div class="mx-auto flex max-w-[45rem] flex-col gap-6">
      <nav>
        <a
          routerLink="/library"
          [queryParams]="null | langQueryParams"
          class="inline-flex w-fit items-center gap-1.5 text-sm font-medium text-accent hover:text-accent-hover"
        >
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path d="M10 3 L5 8 L10 13" stroke="currentColor" stroke-width="1.5" />
          </svg>
          {{ 'library.backToList' | transloco }}
        </a>
      </nav>

      @if (loading()) {
        <p class="text-muted">{{ 'content.loading' | transloco }}</p>
      } @else if (errorCode()) {
        <p class="rounded-card border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900">
          {{ errorMessageKey() | transloco }}
        </p>
      } @else if (item()) {
        <article class="flex flex-col gap-6">
          <!-- The shared banner keeps its own mb-6 for block-flow consumers (list rows,
               teacher profile); this flex/gap-6 layout already spaces it, so neutralize
               the banner's own margin here rather than touching the shared component. -->
          <div class="[&_p]:mb-0">
            <app-translation-fallback-banner [translationFallback]="item()!.translationFallback" />
          </div>

          <header class="flex flex-col gap-3.5">
            <p class="text-[11px] font-semibold uppercase tracking-wide text-accent">
              {{ itemTypeLabelKey(item()!.itemType) | transloco }}
            </p>
            <h1 class="text-4xl font-semibold tracking-tight text-ink">{{ item()!.title }}</h1>
            <div class="flex items-center justify-between gap-4 border-y border-subtle py-3.5">
              <p class="text-xs text-faint">
                {{ 'library.addedOn' | transloco }} {{ item()!.createdAt | date: 'mediumDate' }}
              </p>
              <app-report-button [targetType]="'library_item'" [targetId]="item()!.id" />
            </div>
          </header>

          <p class="whitespace-pre-wrap text-base leading-[1.75] text-[#344054]">
            {{ item()!.description }}
          </p>

          <p>
            <a
              [href]="item()!.url"
              target="_blank"
              rel="noopener noreferrer"
              class="font-medium text-accent underline decoration-border underline-offset-4 hover:text-accent-hover"
            >
              {{ 'library.openExternal' | transloco }}
            </a>
          </p>

          @if (item()!.sourceName || item()!.authorName || item()!.publishedYear) {
            <dl class="grid gap-3 border-t border-subtle pt-5 text-sm text-muted sm:grid-cols-3">
              @if (item()!.sourceName) {
                <div>
                  <dt class="text-xs font-medium uppercase tracking-wide text-faint">
                    {{ 'library.sourceName' | transloco }}
                  </dt>
                  <dd class="text-ink">{{ item()!.sourceName }}</dd>
                </div>
              }
              @if (item()!.authorName) {
                <div>
                  <dt class="text-xs font-medium uppercase tracking-wide text-faint">
                    {{ 'library.authorName' | transloco }}
                  </dt>
                  <dd class="text-ink">{{ item()!.authorName }}</dd>
                </div>
              }
              @if (item()!.publishedYear) {
                <div>
                  <dt class="text-xs font-medium uppercase tracking-wide text-faint">
                    {{ 'library.publishedYear' | transloco }}
                  </dt>
                  <dd class="text-ink">{{ item()!.publishedYear }}</dd>
                </div>
              }
            </dl>
          }
        </article>
      }
    </div>
  `,
})
export class LibraryDetailComponent {
  private readonly api = inject(LibraryApiService);
  private readonly transloco = inject(TranslocoService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly route = inject(ActivatedRoute);
  private readonly pageSeo = inject(PageSeoService);
  private readonly publicOrigin = inject(KNOWHUB_PUBLIC_ORIGIN);

  readonly loading = signal(true);
  readonly errorCode = signal<string | null>(null);
  readonly item = signal<LibraryDetailResponse | null>(null);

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
    const id$ = this.route.paramMap.pipe(
      map((params) => params.get('id') ?? ''),
      distinctUntilChanged(),
    );

    combineLatest([locale$, langQuery$, id$])
      .pipe(
        tap(([, langQuery]) => {
          if (langQuery && langQuery !== this.transloco.getActiveLang()) {
            this.transloco.setActiveLang(langQuery);
          }
          this.loading.set(true);
          this.errorCode.set(null);
        }),
        switchMap(([uiLocale, langQuery, id]) => {
          if (!id) {
            this.item.set(null);
            this.errorCode.set('NOT_FOUND');
            return of(null);
          }
          const requestLocale = langQuery ?? uiLocale;
          return recoverLoadError(this.api.getById(id, requestLocale), (code) => {
            this.item.set(null);
            this.errorCode.set(code);
          }).pipe(
            tap((detail) => {
              if (detail) {
                this.applySeo(detail, requestLocale);
              }
            }),
          );
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((response) => {
        if (response) {
          this.item.set(response);
          this.errorCode.set(null);
        }
        this.loading.set(false);
      });
  }

  itemTypeLabelKey(itemType: (typeof LIBRARY_ITEM_TYPES)[number]): string {
    return `library.itemType.${itemType}`;
  }

  private applySeo(detail: LibraryDetailResponse, activeLocale: I18nLocale): void {
    const path = `/library/${detail.id}`;
    this.pageSeo.applyStaticPageSeo({
      documentTitle: detail.title,
      description: detail.description,
      canonicalUrl: buildPublicPathUrl(this.publicOrigin, path, activeLocale),
      hreflangAlternates: buildPathHreflangAlternates(this.publicOrigin, path),
    });
  }
}
