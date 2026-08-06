import type { ContentDetailResponse } from '@knowhub/contracts';
import { I18N_LOCALES, type I18nLocale } from '@knowhub/i18n';

export type HreflangAlternate = {
  hreflang: I18nLocale | 'x-default';
  href: string;
};

export type ContentPageSeo = {
  documentTitle: string;
  description: string | null;
  canonicalUrl: string;
  og: {
    title: string;
    description: string | null;
    type: 'article';
    url: string;
    imageUrl: string | null;
  };
  hreflangAlternates: HreflangAlternate[];
};

const DEFAULT_LOCALE: I18nLocale = 'uz';

/** Absolute public URL for a content slug in a given UI locale (`?lang=`). */
export function buildContentPublicUrl(origin: string, slug: string, locale: I18nLocale): string {
  const normalizedOrigin = origin.replace(/\/$/, '');
  const path = `/content/${encodeURIComponent(slug)}`;
  return `${normalizedOrigin}${path}?lang=${encodeURIComponent(locale)}`;
}

export function buildContentHreflangAlternates(origin: string, slug: string): HreflangAlternate[] {
  const alternates: HreflangAlternate[] = I18N_LOCALES.map((locale) => ({
    hreflang: locale,
    href: buildContentPublicUrl(origin, slug, locale),
  }));
  alternates.push({
    hreflang: 'x-default',
    href: buildContentPublicUrl(origin, slug, DEFAULT_LOCALE),
  });
  return alternates;
}

/** SEO payload for `GET /content/{slug}` detail (no cover URL until public media URLs exist). */
export function buildContentDetailPageSeo(
  detail: ContentDetailResponse,
  origin: string,
  activeLocale: I18nLocale,
): ContentPageSeo {
  const documentTitle = detail.title;
  const description = detail.summary?.trim() ? detail.summary.trim() : null;
  const canonicalUrl = buildContentPublicUrl(origin, detail.slug, activeLocale);

  return {
    documentTitle,
    description,
    canonicalUrl,
    og: {
      title: documentTitle,
      description,
      type: 'article',
      url: canonicalUrl,
      imageUrl: null,
    },
    hreflangAlternates: buildContentHreflangAlternates(origin, detail.slug),
  };
}
