import type { LocaleCode } from '@knowhub/contracts';

import en from './locales/en.json' with { type: 'json' };
import ru from './locales/ru.json' with { type: 'json' };
import uz from './locales/uz.json' with { type: 'json' };

export const I18N_LOCALES = ['uz', 'ru', 'en'] as const satisfies readonly LocaleCode[];

export type I18nLocale = (typeof I18N_LOCALES)[number];

export type TranslationTree = typeof uz;

/** Nested translation trees keyed by locale code (Transloco / i18next). */
export const translations: Record<I18nLocale, TranslationTree> = {
  uz,
  ru,
  en,
};

/** Resolve a locale file for lazy loading in app bootstrap. */
export async function loadTranslations(locale: I18nLocale): Promise<TranslationTree> {
  switch (locale) {
    case 'uz':
      return (await import('./locales/uz.json', { with: { type: 'json' } }))
        .default as TranslationTree;
    case 'ru':
      return (await import('./locales/ru.json', { with: { type: 'json' } }))
        .default as TranslationTree;
    case 'en':
      return (await import('./locales/en.json', { with: { type: 'json' } }))
        .default as TranslationTree;
  }
}

/** i18n key for a machine-readable API error code (`errors.<code>`). */
export function errorMessageKey(code: string): `errors.${string}` {
  return `errors.${code}`;
}
