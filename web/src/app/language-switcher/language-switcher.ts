import { CdkMenu, CdkMenuItem, CdkMenuTrigger } from '@angular/cdk/menu';
import { ChangeDetectionStrategy, Component, inject, PLATFORM_ID } from '@angular/core';
import { Router } from '@angular/router';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { type I18nLocale } from '@knowhub/i18n';

import { persistLocale } from '../i18n/locale-persistence';

@Component({
  selector: 'app-language-switcher',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CdkMenu, CdkMenuItem, CdkMenuTrigger, TranslocoPipe],
  template: `
    <button
      type="button"
      class="inline-flex items-center gap-1.5 rounded-control px-1.5 py-1.5 text-sm font-medium text-muted hover:text-ink sm:px-2"
      [attr.aria-label]="'common.languageSwitcher.label' | transloco"
      [cdkMenuTriggerFor]="menu"
    >
      <svg width="18" height="18" viewBox="0 0 20 20" fill="none" aria-hidden="true">
        <circle cx="10" cy="10" r="7.5" stroke="currentColor" stroke-width="1.5" />
        <path d="M2.5 10 H17.5" stroke="currentColor" stroke-width="1.5" />
        <path
          d="M10 2.5 C12.5 5 12.5 15 10 17.5 C7.5 15 7.5 5 10 2.5 Z"
          stroke="currentColor"
          stroke-width="1.5"
        />
      </svg>
      <span class="hidden sm:inline">{{ activeLangCode() }}</span>
    </button>

    <ng-template #menu>
      <div
        cdkMenu
        class="flex min-w-36 flex-col gap-0.5 rounded-card border border-border bg-surface p-1 shadow-card"
      >
        <button
          cdkMenuItem
          type="button"
          class="rounded-control px-3 py-2 text-left text-sm text-ink hover:bg-page"
          (click)="select('uz')"
        >
          {{ 'common.languageSwitcher.uz' | transloco }}
        </button>
        <button
          cdkMenuItem
          type="button"
          class="rounded-control px-3 py-2 text-left text-sm text-ink hover:bg-page"
          (click)="select('ru')"
        >
          {{ 'common.languageSwitcher.ru' | transloco }}
        </button>
        <button
          cdkMenuItem
          type="button"
          class="rounded-control px-3 py-2 text-left text-sm text-ink hover:bg-page"
          (click)="select('en')"
        >
          {{ 'common.languageSwitcher.en' | transloco }}
        </button>
      </div>
    </ng-template>
  `,
})
export class LanguageSwitcher {
  private readonly transloco = inject(TranslocoService);
  private readonly platformId = inject(PLATFORM_ID);
  private readonly router = inject(Router);

  /** Short uppercase code for the trigger button (e.g. "UZ"). Re-read on every change
   * detection pass — cheap, and zoneless still runs one after `select()`'s own event and
   * after locale persistence resolves on bootstrap, so it stays in sync without a new
   * reactive dependency on `TranslocoService`. */
  activeLangCode(): string {
    return this.transloco.getActiveLang().toUpperCase();
  }

  select(locale: I18nLocale): void {
    this.transloco.setActiveLang(locale);
    persistLocale(locale, this.platformId);
    void this.router.navigate([], {
      queryParams: { lang: locale },
      queryParamsHandling: 'merge',
    });
  }
}
