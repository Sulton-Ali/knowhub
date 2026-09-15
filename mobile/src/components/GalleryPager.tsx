import type { ContentGalleryItem } from '@knowhub/contracts';
import type { I18nLocale } from '@knowhub/i18n';
import { Image } from 'expo-image';
import { Dimensions, FlatList, Text, View } from 'react-native';

import { resolveGalleryCaption } from '../content/resolve-gallery-caption';
import { pickCoverImageUrl } from '../content/pick-cover-image-url';

/** Horizontal, one-at-a-time pager over a content item's `content_media` gallery —
 * mirrors `web/`'s grid (`content-gallery.component.ts`) as a swipeable pager, the RN
 * reading pattern for a photo set, with the same per-locale caption fallback. */
export function GalleryPager({
  images,
  locale,
}: {
  images: ContentGalleryItem[];
  locale: I18nLocale;
}) {
  const width = Dimensions.get('window').width;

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
                placeholder={item.blurhash ?? undefined}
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
