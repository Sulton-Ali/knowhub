import type { ContentPublicCover, ContentType } from '@knowhub/contracts';
import { Image } from 'expo-image';
import { View } from 'react-native';

import { blurhashPlaceholder } from '../content/blurhash-placeholder';
import { pickCoverImageUrl } from '../content/pick-cover-image-url';

/** Flat placeholder colours, one per content type — same vocabulary as
 * `web/`'s content-list placeholder gradients, simplified to a single flat tone since
 * `expo-image` (not NativeWind, see below) does not read Tailwind `className` here. */
const PLACEHOLDER_COLOR_BY_TYPE: Record<ContentType, string> = {
  post: '#d1fae5',
  video: '#e0e7ff',
  photo_gallery: '#fef3c7',
};

/**
 * Cover image for a content card/detail header — `expo-image` with a blurhash
 * placeholder while loading, or a flat colour block when there's no `cover` at all
 * (docs/05-API.md § Public cover: omitted when there's no ready variant).
 *
 * Uses the `style` prop, not NativeWind `className`: NativeWind 4.2.6 only wires
 * `className` support into core `react-native` components out of the box (View, Text,
 * Image, …) via its Babel transform — a third-party component like `expo-image`'s
 * `Image` needs an explicit `cssInterop()` registration to accept it, which is
 * unrequested extra surface for a single style prop here.
 */
export function ContentCoverImage({
  cover,
  type,
  aspectRatio = 16 / 9,
}: {
  cover: ContentPublicCover | undefined;
  type: ContentType;
  aspectRatio?: number;
}) {
  const uri = cover ? pickCoverImageUrl(cover.variants) : undefined;
  if (!uri) {
    return (
      <View
        style={{ width: '100%', aspectRatio, backgroundColor: PLACEHOLDER_COLOR_BY_TYPE[type] }}
      />
    );
  }
  return (
    <Image
      source={{ uri }}
      placeholder={blurhashPlaceholder(cover?.blurhash)}
      contentFit="cover"
      transition={200}
      style={{ width: '100%', aspectRatio }}
    />
  );
}
