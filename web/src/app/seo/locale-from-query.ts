import { type I18nLocale, I18N_LOCALES } from '@knowhub/i18n';

/** `?lang=` on public pages — pairs with hreflang alternate URLs (strategy A). */
export function localeFromLangQuery(value: string | null | undefined): I18nLocale | null {
  if (value == null || value === '') {
    return null;
  }
  return (I18N_LOCALES as readonly string[]).includes(value) ? (value as I18nLocale) : null;
}
