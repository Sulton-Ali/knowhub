import type { LocaleCode } from '@knowhub/contracts';

import type { ContentTranslationRow } from './content.repository';

export type ResolvedTranslation = {
  translation: ContentTranslationRow;
  locale: LocaleCode;
  translationFallback: boolean;
};

const LOCALE_ORDER: LocaleCode[] = ['uz', 'ru', 'en'];

/**
 * Three-step content translation resolution (docs/03-ARCHITECTURE.md § Internationalisation;
 * task T12 step 3 — any available when original is missing).
 */
export function resolveContentTranslation(
  translations: ContentTranslationRow[],
  requestedLocale: LocaleCode,
  originalLocale: LocaleCode,
): ResolvedTranslation | undefined {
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

  const original = byLocale.get(originalLocale);
  if (original !== undefined) {
    return {
      translation: original,
      locale: originalLocale,
      translationFallback: true,
    };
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
