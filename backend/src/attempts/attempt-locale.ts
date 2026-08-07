import type { LocaleCode } from '@knowhub/contracts';

/**
 * Three-step assessment translation resolution (docs/04-DATA-MODEL.md § 7 — Attempts):
 * attempt locale -> tests.original_locale -> any available translation. Mirrors
 * `resolveContentTranslation` (backend/src/content/content-locale.ts) — the same rule,
 * because the assessment module has no locale resolver of its own today.
 *
 * `questions` and `question_options` carry no `original_locale` of their own, so the
 * fallback anchor is always the parent test's `originalLocale`, passed in by the caller.
 *
 * Used by attempt start (T4) to resolve each question prompt and option's text before
 * freezing it into `attempt_question_options.text`, which is `NOT NULL` — getting this
 * wrong is a 500 at attempt start, not a missing-translation marker. uz-only content is
 * deliberately seeded in this project, so the "any available" step is exercised in
 * practice, not just in theory.
 */

export type LocaleTagged = { locale: LocaleCode };

export type ResolvedAssessmentTranslation<T extends LocaleTagged> = {
  translation: T;
  locale: LocaleCode;
  translationFallback: boolean;
};

const LOCALE_ORDER: LocaleCode[] = ['uz', 'ru', 'en'];

export function resolveAssessmentTranslation<T extends LocaleTagged>(
  translations: T[],
  attemptLocale: LocaleCode,
  testOriginalLocale: LocaleCode,
): ResolvedAssessmentTranslation<T> | undefined {
  if (translations.length === 0) {
    return undefined;
  }

  const byLocale = new Map(translations.map((tr) => [tr.locale, tr]));

  const requested = byLocale.get(attemptLocale);
  if (requested !== undefined) {
    return {
      translation: requested,
      locale: attemptLocale,
      translationFallback: false,
    };
  }

  const original = byLocale.get(testOriginalLocale);
  if (original !== undefined) {
    return {
      translation: original,
      locale: testOriginalLocale,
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
