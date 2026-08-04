import { isPlatformBrowser } from '@angular/common';
import { I18N_LOCALES, type I18nLocale } from '@knowhub/i18n';

const STORAGE_KEY = 'knowhub.admin.locale';

export function isI18nLocale(value: string): value is I18nLocale {
  return (I18N_LOCALES as readonly string[]).includes(value);
}

export function readStoredLocale(platformId: object): I18nLocale {
  if (!isPlatformBrowser(platformId)) {
    return 'uz';
  }

  const stored = localStorage.getItem(STORAGE_KEY);
  if (stored !== null && isI18nLocale(stored)) {
    return stored;
  }

  return 'uz';
}

export function persistLocale(locale: I18nLocale, platformId: object): void {
  if (!isPlatformBrowser(platformId)) {
    return;
  }
  localStorage.setItem(STORAGE_KEY, locale);
}
