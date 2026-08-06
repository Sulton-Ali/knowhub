import type { ContentPublicCoverVariant, MediaVariantFormat } from '@knowhub/contracts';
import { MEDIA_VARIANT_FORMATS } from '@knowhub/contracts';

export type ContentCoverPictureSource = {
  media: string | null;
  type: string;
  srcset: string;
};

export type ContentCoverPictureModel = {
  sources: ContentCoverPictureSource[];
  imgSrc: string;
  imgSrcset?: string;
};

const FORMAT_ORDER: MediaVariantFormat[] = [...MEDIA_VARIANT_FORMATS];

const LABEL_BREAKPOINTS: Array<{ label: 'lg' | 'md' | 'sm'; media: string | null }> = [
  { label: 'lg', media: '(min-width: 960px)' },
  { label: 'md', media: '(min-width: 480px)' },
  { label: 'sm', media: null },
];

function variantUrl(
  variants: ContentPublicCoverVariant[],
  label: 'lg' | 'md' | 'sm',
  format: MediaVariantFormat,
): string | undefined {
  return variants.find((v) => v.label === label && v.format === format)?.url;
}

/** Builds `<picture>` sources: largest breakpoints first, avif → webp → jpeg within each. */
export function buildContentCoverPictureModel(
  variants: ContentPublicCoverVariant[],
): ContentCoverPictureModel | undefined {
  if (variants.length === 0) {
    return undefined;
  }

  const sources: ContentCoverPictureSource[] = [];
  for (const { label, media } of LABEL_BREAKPOINTS) {
    for (const format of FORMAT_ORDER) {
      const url = variantUrl(variants, label, format);
      if (url === undefined) {
        continue;
      }
      sources.push({
        media,
        type: `image/${format === 'jpeg' ? 'jpeg' : format}`,
        srcset: url,
      });
    }
  }

  const fallback =
    variantUrl(variants, 'sm', 'jpeg') ??
    variantUrl(variants, 'md', 'jpeg') ??
    variantUrl(variants, 'lg', 'jpeg') ??
    variants.find((v) => v.format === 'jpeg')?.url ??
    variants[0]?.url;

  if (fallback === undefined) {
    return undefined;
  }

  return { sources, imgSrc: fallback };
}
