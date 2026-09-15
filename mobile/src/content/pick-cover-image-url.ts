import type { ContentPublicCoverVariant } from '@knowhub/contracts';

/**
 * Picks one variant URL for `expo-image`, which takes a single `source.uri` rather than
 * `web/`'s `<picture>` multi-source model (`content-cover-picture.component.ts`'s
 * `buildContentCoverPictureModel`). Prefers the **md** label (a reasonable single size for
 * a phone screen), falling back through lg → sm → any variant present; within a label,
 * `avif` → `webp` → `jpeg`, same format preference `MEDIA_VARIANT_FORMATS` declares.
 */
export function pickCoverImageUrl(variants: ContentPublicCoverVariant[]): string | undefined {
  const labelOrder: Array<'md' | 'lg' | 'sm'> = ['md', 'lg', 'sm'];
  const formatOrder: ContentPublicCoverVariant['format'][] = ['avif', 'webp', 'jpeg'];

  for (const label of labelOrder) {
    for (const format of formatOrder) {
      const match = variants.find((v) => v.label === label && v.format === format);
      if (match) {
        return match.url;
      }
    }
  }
  return variants[0]?.url;
}
