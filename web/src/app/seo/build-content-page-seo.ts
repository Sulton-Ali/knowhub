import type {
  ContentDetailResponse,
  ContentPublicCover,
  MediaVariantFormat,
  MediaVariantLabel,
} from '@knowhub/contracts';
import { I18N_LOCALES, type I18nLocale } from '@knowhub/i18n';

const OG_COVER_LABEL_ORDER: MediaVariantLabel[] = ['lg', 'md', 'sm'];
const OG_COVER_FORMAT_ORDER: MediaVariantFormat[] = ['jpeg', 'webp', 'avif'];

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

/** Stable public cover URL for Open Graph (largest label, widest-compatible format). */
export function pickContentCoverOgImageUrl(cover: ContentPublicCover | undefined): string | null {
  const variants = cover?.variants;
  if (variants === undefined || variants.length === 0) {
    return null;
  }

  for (const label of OG_COVER_LABEL_ORDER) {
    for (const format of OG_COVER_FORMAT_ORDER) {
      const match = variants.find((v) => v.label === label && v.format === format);
      if (match !== undefined) {
        return match.url;
      }
    }
  }

  return null;
}

/** SEO payload for `GET /content/{slug}` detail reader route. */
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
      imageUrl: pickContentCoverOgImageUrl(detail.cover),
    },
    hreflangAlternates: buildContentHreflangAlternates(origin, detail.slug),
  };
}
