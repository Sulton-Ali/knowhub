import type { LocaleCode } from '@knowhub/contracts';

import type { LibraryTranslationRow } from './library.repository';

export type ResolvedLibraryTranslation = {
  translation: LibraryTranslationRow;
  locale: LocaleCode;
  translationFallback: boolean;
};

const LOCALE_ORDER: LocaleCode[] = ['uz', 'ru', 'en'];

/**
 * Locale resolution for library rows (same three-step contract as public content reads).
 */
export function resolveLibraryTranslation(
  translations: LibraryTranslationRow[],
  requestedLocale: LocaleCode,
  contentLocale: LocaleCode | null,
): ResolvedLibraryTranslation | undefined {
  if (translations.length === 0) {
    return undefined;
  }

  const byLocale = new Map(translations.map((tr) => [tr.locale, tr]));

  const requested = byLocale.get(requestedLocale);
  if (requested !== undefined) {
    return {
      translation: requested,
      locale: requestedLocale,
      translationFallback: false,
    };
  }

  if (contentLocale !== null) {
    const original = byLocale.get(contentLocale);
    if (original !== undefined) {
      return {
        translation: original,
        locale: contentLocale,
        translationFallback: true,
      };
    }
  }

  for (const locale of LOCALE_ORDER) {
    const any = byLocale.get(locale);
    if (any !== undefined) {
      return {
        translation: any,
        locale,
        translationFallback: true,
      };
    }
  }

  const fallback = translations[0];
  if (fallback === undefined) {
    return undefined;
  }
  return {
    translation: fallback,
    locale: fallback.locale,
    translationFallback: true,
  };
}
