import { ChangeDetectionStrategy, Component, inject, PLATFORM_ID } from '@angular/core';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { I18N_LOCALES, type I18nLocale } from '@knowhub/i18n';

import { persistLocale } from '../i18n/locale-persistence';

@Component({
  selector: 'app-language-switcher',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe],
  template: `
    <select
      class="cursor-pointer rounded-[6px] border-none bg-transparent p-0 text-[11px] text-[var(--kh-color-text-3)] hover:text-[var(--kh-color-accent)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--kh-color-accent)]"
      [attr.aria-label]="'common.languageSwitcher.label' | transloco"
      (change)="onSelectChange($event)"
    >
      @for (locale of locales; track locale) {
        <option [value]="locale" [selected]="locale === transloco.activeLang()">
          {{ localeLabelKey(locale) | transloco }}
        </option>
      }
    </select>
  `,
})
export class LanguageSwitcherComponent {
  protected readonly transloco = inject(TranslocoService);
  protected readonly locales = I18N_LOCALES;
  private readonly platformId = inject(PLATFORM_ID);

  protected localeLabelKey(locale: I18nLocale): string {
    return `common.languageSwitcher.${locale}`;
  }

  protected onSelectChange(event: Event): void {
    const value = (event.target as HTMLSelectElement).value as I18nLocale;
    this.onLocaleChange(value);
  }

  onLocaleChange(locale: I18nLocale): void {
    this.transloco.setActiveLang(locale);
    persistLocale(locale, this.platformId);
  }
}
