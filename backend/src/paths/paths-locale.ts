import type { LocaleCode } from '@knowhub/contracts';

export type PathTranslationRow = { locale: LocaleCode; title: string; [key: string]: unknown };

export type ResolvedPathTranslation<T extends PathTranslationRow> = {
  translation: T;
  locale: LocaleCode;
  translationFallback: boolean;
};

const LOCALE_ORDER: LocaleCode[] = ['uz', 'ru', 'en'];

/**
 * Locale resolution for `learning_paths` rows — same three-step contract as public
 * content/library reads (`03-ARCHITECTURE.md` § Internationalisation), minus the
 * "anchor" step (`original_locale` for content, `content_locale` for library):
 * `learning_paths` has no locale-anchoring column at all
 * (`ModerationRepository`'s class-level JSDoc, `04-DATA-MODEL.md` § 9), so resolution
 * goes straight from the requested locale to the fixed `uz` → `ru` → `en` fallback order.
 */
export function resolvePathTranslation<T extends PathTranslationRow>(
  translations: T[],
  requestedLocale: LocaleCode,
): ResolvedPathTranslation<T> | undefined {
  if (translations.length === 0) {
    return undefined;
  }

  const byLocale = new Map(translations.map((tr) => [tr.locale, tr]));

  const requested = byLocale.get(requestedLocale);
  if (requested !== undefined) {
    return { translation: requested, locale: requestedLocale, translationFallback: false };
  }

  for (const locale of LOCALE_ORDER) {
    const any = byLocale.get(locale);
    if (any !== undefined) {
      return { translation: any, locale, translationFallback: true };
    }
  }

  const fallback = translations[0];
  if (fallback === undefined) {
    return undefined;
  }
  return { translation: fallback, locale: fallback.locale, translationFallback: true };
}
