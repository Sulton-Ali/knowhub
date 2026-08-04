import { isDevMode, PLATFORM_ID, provideAppInitializer, inject } from '@angular/core';
import { provideTransloco, TranslocoService } from '@jsverse/transloco';
import { I18N_LOCALES, translations } from '@knowhub/i18n';

import { KnowhubTranslocoLoader } from './knowhub-transloco-loader';
import { readStoredLocale } from './locale-persistence';

export function provideKnowhubI18n() {
  return [
    ...provideTransloco({
      config: {
        availableLangs: [...I18N_LOCALES],
        defaultLang: 'uz',
        fallbackLang: 'en',
        reRenderOnLangChange: true,
        prodMode: !isDevMode(),
      },
      loader: KnowhubTranslocoLoader,
    }),
    provideAppInitializer(async () => {
      const transloco = inject(TranslocoService);
      const platformId = inject(PLATFORM_ID);

      for (const locale of I18N_LOCALES) {
        transloco.setTranslation(translations[locale], locale);
      }

      const lang = readStoredLocale(platformId);
      transloco.setActiveLang(lang);
    }),
  ];
}
