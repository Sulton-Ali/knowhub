import type { LocaleCode } from '@knowhub/contracts';

import type { BadgeTranslationRow } from './badges.repository';

/**
 * Badge translation resolution — badges have no `original_locale` (like categories and
 * tags), so this mirrors `taxonomy-locale.ts`'s `resolveCategoryTranslation` exactly:
 * requested locale first, then uz -> ru -> en, then whatever exists. Its own file, not a
 * shared import, matching this repo's existing per-module locale-resolution files
 * (`taxonomy-locale.ts`, `library-locale.ts`, `content-locale.ts`).
 */
export type ResolvedBadgeTranslation = {
  translation: BadgeTranslationRow;
  locale: LocaleCode;
  translationFallback: boolean;
};

const LOCALE_ORDER: LocaleCode[] = ['uz', 'ru', 'en'];

export function resolveBadgeTranslation(
  translations: BadgeTranslationRow[],
  requestedLocale: LocaleCode,
): ResolvedBadgeTranslation | undefined {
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
