import { I18N_LOCALES, type I18nLocale } from '@knowhub/i18n';

import type { HreflangAlternate } from './build-content-page-seo';

const DEFAULT_LOCALE: I18nLocale = 'uz';

/** Absolute public URL for a path with `?lang=` (strategy A — no /:locale/ prefix). */
export function buildPublicPathUrl(origin: string, path: string, locale: I18nLocale): string {
  const normalizedOrigin = origin.replace(/\/$/, '');
  if (path === '/' || path === '') {
    return `${normalizedOrigin}/?lang=${encodeURIComponent(locale)}`;
  }
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return `${normalizedOrigin}${normalizedPath}?lang=${encodeURIComponent(locale)}`;
}

export function buildPathHreflangAlternates(origin: string, path: string): HreflangAlternate[] {
  const alternates: HreflangAlternate[] = I18N_LOCALES.map((locale) => ({
    hreflang: locale,
    href: buildPublicPathUrl(origin, path, locale),
  }));
  alternates.push({
    hreflang: 'x-default',
    href: buildPublicPathUrl(origin, path, DEFAULT_LOCALE),
  });
  return alternates;
}
