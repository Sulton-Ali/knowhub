import type { ContentGalleryItem, ContentPublicCover, GalleryCaption } from '@knowhub/contracts';

import type { ContentMediaRow } from './content-media.repository';

/**
 * Turns `content_media` rows into the public `ContentGalleryItem` shape, reusing the
 * same ready-asset lookup `cover` hydration already builds (`content-public-cover.ts`).
 * A row whose `mediaId` has no entry in `coverMap` (not `ready`, or no qualifying
 * sm/md/lg variant) is dropped from the result entirely — same omission rule `cover`
 * uses (docs/05-API.md § Gallery).
 */
export function buildGalleryItems(
  rows: ContentMediaRow[],
  coverMap: Map<string, ContentPublicCover>,
): ContentGalleryItem[] {
  const items: ContentGalleryItem[] = [];
  for (const row of rows) {
    const cover = coverMap.get(row.mediaId);
    if (cover === undefined) {
      continue;
    }
    items.push({
      mediaId: row.mediaId,
      sortOrder: row.sortOrder,
      blurhash: cover.blurhash,
      variants: cover.variants,
      caption: row.caption as GalleryCaption,
    });
  }
  return items;
}
