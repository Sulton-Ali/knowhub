import { ChangeDetectionStrategy, Component, DestroyRef, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { type I18nLocale } from '@knowhub/i18n';
import { combineLatest, distinctUntilChanged, map, startWith, tap } from 'rxjs';

import { buildPathHreflangAlternates, buildPublicPathUrl } from '../../seo/build-public-path-seo';
import { LangQueryParamsPipe } from '../../i18n/lang-query-params.pipe';
import { localeFromLangQuery } from '../../seo/locale-from-query';
import { PageSeoService } from '../../seo/page-seo.service';
import { KNOWHUB_PUBLIC_ORIGIN } from '../../seo/public-origin';

@Component({
  selector: 'app-home',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, RouterLink, LangQueryParamsPipe],
  template: `
    <h1 class="text-3xl font-semibold tracking-tight">{{ 'common.appName' | transloco }}</h1>
    <p class="mt-4 flex flex-wrap gap-x-6 gap-y-2">
      <a
        routerLink="/content"
        [queryParams]="null | langQueryParams"
        class="text-base font-medium text-slate-800 underline decoration-slate-300 underline-offset-4 hover:decoration-slate-600"
      >
        {{ 'content.feedLink' | transloco }}
      </a>
      <a
        routerLink="/search"
        [queryParams]="null | langQueryParams"
        class="text-base font-medium text-slate-800 underline decoration-slate-300 underline-offset-4 hover:decoration-slate-600"
      >
        {{ 'nav.search' | transloco }}
      </a>
      <a
        routerLink="/categories"
        [queryParams]="null | langQueryParams"
        class="text-base font-medium text-slate-800 underline decoration-slate-300 underline-offset-4 hover:decoration-slate-600"
      >
        {{ 'nav.categories' | transloco }}
      </a>
      <a
        routerLink="/library"
        [queryParams]="null | langQueryParams"
        class="text-base font-medium text-slate-800 underline decoration-slate-300 underline-offset-4 hover:decoration-slate-600"
      >
        {{ 'nav.library' | transloco }}
      </a>
    </p>
  `,
})
export class HomeComponent {
  private readonly transloco = inject(TranslocoService);
  private readonly route = inject(ActivatedRoute);
  private readonly pageSeo = inject(PageSeoService);
  private readonly publicOrigin = inject(KNOWHUB_PUBLIC_ORIGIN);
  private readonly destroyRef = inject(DestroyRef);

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
          const activeLocale = langQuery ?? uiLocale;
          const path = '/';
          this.pageSeo.applyStaticPageSeo({
            documentTitle: this.transloco.translate('common.appName'),
            description: null,
            canonicalUrl: buildPublicPathUrl(this.publicOrigin, path, activeLocale),
            hreflangAlternates: buildPathHreflangAlternates(this.publicOrigin, path),
          });
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe();
  }
}
