import type { ContentGalleryItem } from '@knowhub/contracts';
import type { I18nLocale } from '@knowhub/i18n';
import { Image } from 'expo-image';
import { FlatList, Text, View, useWindowDimensions } from 'react-native';

import { blurhashPlaceholder } from '../content/blurhash-placeholder';
import { resolveGalleryCaption } from '../content/resolve-gallery-caption';
import { pickCoverImageUrl } from '../content/pick-cover-image-url';

/** Horizontal, one-at-a-time pager over a content item's `content_media` gallery —
 * mirrors `web/`'s grid (`content-gallery.component.ts`) as a swipeable pager, the RN
 * reading pattern for a photo set, with the same per-locale caption fallback.
 *
 * `useWindowDimensions()` (reactive), not `Dimensions.get('window')` (a one-time
 * snapshot) — a rotation or split-screen resize while the gallery is open would
 * otherwise leave every page at the stale width (phase-8/m4 review, MINOR 12).
 * `recyclingKey={item.mediaId}` tells `expo-image` this cell is a different image when
 * `FlatList` recycles the underlying view for a new item, so it doesn't flash the
 * previous page's image for a frame first. */
export function GalleryPager({
  images,
  locale,
}: {
  images: ContentGalleryItem[];
  locale: I18nLocale;
}) {
  const { width } = useWindowDimensions();

  return (
    <FlatList
      data={images}
      horizontal
      pagingEnabled
      showsHorizontalScrollIndicator={false}
      keyExtractor={(item) => item.mediaId}
      renderItem={({ item }) => {
        const uri = pickCoverImageUrl(item.variants);
        const caption = resolveGalleryCaption(item.caption, locale);
        return (
          <View style={{ width }}>
            {uri && (
              <Image
                source={{ uri }}
                placeholder={blurhashPlaceholder(item.blurhash)}
                recyclingKey={item.mediaId}
                contentFit="cover"
                style={{
                  width: width - 32,
                  aspectRatio: 1,
                  marginHorizontal: 16,
                  borderRadius: 12,
                }}
              />
            )}
            {caption && <Text className="text-muted mt-2 px-4 text-center text-xs">{caption}</Text>}
          </View>
        );
      }}
    />
  );
}
