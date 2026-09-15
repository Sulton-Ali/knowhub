import type { LocaleCode } from '@knowhub/contracts';

import en from '../en.json' with { type: 'json' };
import ru from '../ru.json' with { type: 'json' };
import uz from '../uz.json' with { type: 'json' };

export const I18N_LOCALES = ['uz', 'ru', 'en'] as const satisfies readonly LocaleCode[];

export type I18nLocale = (typeof I18N_LOCALES)[number];

export type TranslationTree = typeof uz;

/** Nested translation trees keyed by locale code (Transloco / i18next). */
export const translations: Record<I18nLocale, TranslationTree> = {
  uz,
  ru,
  en,
};

/** i18n key for a machine-readable API error code (`errors.<code>`). */
export function errorMessageKey(code: string): `errors.${string}` {
  return `errors.${code}`;
}
