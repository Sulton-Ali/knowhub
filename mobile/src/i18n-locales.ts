import type { I18nLocale } from '@knowhub/i18n';

/**
 * The three supported locales, factored out of `src/i18n.ts` into their own
 * side-effect-free module: `src/i18n.ts` calls `i18n.use(...).init(...)` at import
 * time, so `src/api/public.ts` validating `i18n.resolvedLanguage` against this list
 * (MINOR 9, phase-8/m4 review) imports this file directly rather than pulling the
 * whole i18next bootstrap into a fetch helper's module graph.
 */
export const SUPPORTED_LOCALES = ['uz', 'ru', 'en'] as const satisfies readonly I18nLocale[];
