import { isPlatformBrowser, DOCUMENT } from '@angular/common';
import { isDevMode, PLATFORM_ID, provideAppInitializer, inject } from '@angular/core';
import { provideTransloco, TranslocoService } from '@jsverse/transloco';
import { I18N_LOCALES, translations, type I18nLocale } from '@knowhub/i18n';

import { KnowhubTranslocoLoader } from './knowhub-transloco-loader';
import { readStoredLocale } from './locale-persistence';
import { localeFromLangQuery } from '../seo/locale-from-query';

function resolveInitialLocale(platformId: object): I18nLocale {
  if (isPlatformBrowser(platformId)) {
    const fromQuery = localeFromLangQuery(
      new URLSearchParams(globalThis.location.search).get('lang'),
    );
    if (fromQuery) {
      return fromQuery;
    }
  }
  return readStoredLocale(platformId);
}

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
      const document = inject(DOCUMENT);

      for (const locale of I18N_LOCALES) {
        transloco.setTranslation(translations[locale], locale);
      }

      const lang = resolveInitialLocale(platformId);
      transloco.setActiveLang(lang);
      document.documentElement.lang = lang;

      transloco.langChanges$.subscribe((next) => {
        document.documentElement.lang = next;
      });
    }),
  ];
}
