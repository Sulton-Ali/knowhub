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
      class="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-800 shadow-sm hover:bg-slate-50"
      [cdkMenuTriggerFor]="menu"
    >
      {{ 'common.languageSwitcher.label' | transloco }}
    </button>

    <ng-template #menu>
      <div
        cdkMenu
        class="flex min-w-40 flex-col rounded-lg border border-slate-200 bg-white p-1 shadow-lg"
      >
        <button
          cdkMenuItem
          type="button"
          class="rounded-md px-3 py-2 text-left text-sm text-slate-800 hover:bg-slate-100"
          (click)="select('uz')"
        >
          {{ 'common.languageSwitcher.uz' | transloco }}
        </button>
        <button
          cdkMenuItem
          type="button"
          class="rounded-md px-3 py-2 text-left text-sm text-slate-800 hover:bg-slate-100"
          (click)="select('ru')"
        >
          {{ 'common.languageSwitcher.ru' | transloco }}
        </button>
        <button
          cdkMenuItem
          type="button"
          class="rounded-md px-3 py-2 text-left text-sm text-slate-800 hover:bg-slate-100"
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

  select(locale: I18nLocale): void {
    this.transloco.setActiveLang(locale);
    persistLocale(locale, this.platformId);
    void this.router.navigate([], {
      queryParams: { lang: locale },
      queryParamsHandling: 'merge',
    });
  }
}
