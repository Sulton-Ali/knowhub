import type { ContentListItem, ContentType } from '@knowhub/contracts';
import { Link } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Pressable, Text, View } from 'react-native';

import { ContentCoverImage } from './ContentCoverImage';

const TYPE_LABEL_KEY: Record<ContentType, string> = {
  post: 'content.typePost',
  video: 'content.typeVideo',
  photo_gallery: 'content.typeGallery',
};

/** One feed card — cover, type chip, title, summary, published date. No author name:
 * `ContentListItem` carries `authorId` only, not a display name (docs/05-API.md §
 * Content — public reads); `web/`'s own list card doesn't show one either — see
 * `mobile/README.md` § Reading for why. */
export function ContentCard({ item }: { item: ContentListItem }) {
  const { t } = useTranslation();
  const publishedAt = item.publishedAt
    ? new Date(item.publishedAt).toLocaleDateString(undefined, { dateStyle: 'medium' })
    : null;

  return (
    <Link href={{ pathname: '/content/[slug]', params: { slug: item.slug } }} asChild>
      <Pressable
        testID="content-card"
        className="border-border mb-4 overflow-hidden rounded-card border bg-surface"
      >
        <ContentCoverImage cover={item.cover} type={item.type} />
        <View className="gap-1.5 p-4">
          <Text className="text-faint text-[11px] font-semibold uppercase tracking-wide">
            {t(TYPE_LABEL_KEY[item.type])}
          </Text>
          <Text className="text-ink text-[15px] font-semibold leading-snug" numberOfLines={2}>
            {item.title}
          </Text>
          {item.summary ? (
            <Text className="text-muted text-[13px]" numberOfLines={2}>
              {item.summary}
            </Text>
          ) : null}
          {publishedAt ? <Text className="text-muted mt-1 text-[13px]">{publishedAt}</Text> : null}
        </View>
      </Pressable>
    </Link>
  );
}
