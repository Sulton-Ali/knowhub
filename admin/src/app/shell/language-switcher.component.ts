import { ChangeDetectionStrategy, Component, inject, PLATFORM_ID } from '@angular/core';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatSelectModule } from '@angular/material/select';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { I18N_LOCALES, type I18nLocale } from '@knowhub/i18n';

import { persistLocale } from '../i18n/locale-persistence';

@Component({
  selector: 'app-language-switcher',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatFormFieldModule, MatSelectModule, TranslocoPipe],
  template: `
    <mat-form-field subscriptSizing="dynamic" class="min-w-40">
      <mat-label>{{ 'common.languageSwitcher.label' | transloco }}</mat-label>
      <mat-select
        [value]="transloco.getActiveLang()"
        (valueChange)="onLocaleChange($event)"
        [attr.aria-label]="'common.languageSwitcher.label' | transloco"
      >
        @for (locale of locales; track locale) {
          <mat-option [value]="locale">
            {{ localeLabelKey(locale) | transloco }}
          </mat-option>
        }
      </mat-select>
    </mat-form-field>
  `,
})
export class LanguageSwitcherComponent {
  protected readonly transloco = inject(TranslocoService);
  protected readonly locales = I18N_LOCALES;
  private readonly platformId = inject(PLATFORM_ID);

  protected localeLabelKey(locale: I18nLocale): string {
    return `common.languageSwitcher.${locale}`;
  }

  onLocaleChange(locale: I18nLocale): void {
    this.transloco.setActiveLang(locale);
    persistLocale(locale, this.platformId);
  }
}
