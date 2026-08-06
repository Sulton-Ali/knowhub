import type { LocaleCode } from '@knowhub/contracts';

import type { CategoryTranslationRow, TagTranslationRow } from './taxonomy.repository';

export type ResolvedCategoryTranslation = {
  translation: CategoryTranslationRow;
  locale: LocaleCode;
  translationFallback: boolean;
};

const LOCALE_ORDER: LocaleCode[] = ['uz', 'ru', 'en'];

/**
 * Category translation resolution (docs/03-ARCHITECTURE.md § Internationalisation).
 * Categories have no `original_locale`; after the requested locale, fall back in uz → ru → en order.
 */
export function resolveCategoryTranslation(
  translations: CategoryTranslationRow[],
  requestedLocale: LocaleCode,
): ResolvedCategoryTranslation | undefined {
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

  for (const locale of LOCALE_ORDER) {
    const match = byLocale.get(locale);
    if (match !== undefined) {
      return {
        translation: match,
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

export type ResolvedTagTranslation = {
  translation: TagTranslationRow;
  locale: LocaleCode;
  translationFallback: boolean;
};

/** Tag names resolve like categories — uz → ru → en after the requested locale. */
export function resolveTagTranslation(
  translations: TagTranslationRow[],
  requestedLocale: LocaleCode,
): ResolvedTagTranslation | undefined {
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

  for (const locale of LOCALE_ORDER) {
    const match = byLocale.get(locale);
    if (match !== undefined) {
      return {
        translation: match,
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
