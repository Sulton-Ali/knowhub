import type { ContentListItem, ContentType } from '@knowhub/contracts';
import { Link } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Pressable, Text, View } from 'react-native';

import { ContentCoverImage } from './ContentCoverImage';
import { HighlightedText } from './HighlightedText';

const TYPE_LABEL_KEY: Record<ContentType, string> = {
  post: 'content.typePost',
  video: 'content.typeVideo',
  photo_gallery: 'content.typeGallery',
};

/**
 * One feed card — cover, type chip, title, summary, published date. No author name:
 * `ContentListItem` carries `authorId` only, not a display name (docs/05-API.md §
 * Content — public reads); `web/`'s own list card doesn't show one either — see
 * `mobile/README.md` § Reading for why.
 *
 * `showCover` (default `true`) skips `ContentCoverImage` entirely rather than falling
 * through to its own placeholder block — the Search tab passes `false` since a search
 * hit (`toContentListItem`) never has a real cover, and a blank 16:9 placeholder per row
 * added nothing (phase-8/m7 review, MINOR 4). `highlight` — present only on a search hit
 * (docs/05-API.md § Search) — renders the title via `HighlightedText` instead of plain
 * text (MINOR 5).
 */
export function ContentCard({
  item,
  showCover = true,
  highlight,
}: {
  item: ContentListItem;
  showCover?: boolean;
  highlight?: string;
}) {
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
        {showCover ? <ContentCoverImage cover={item.cover} type={item.type} /> : null}
        <View className="gap-1.5 p-4">
          <Text className="text-faint text-[11px] font-semibold uppercase tracking-wide">
            {t(TYPE_LABEL_KEY[item.type])}
          </Text>
          <HighlightedText
            text={item.title}
            highlight={highlight}
            className="text-ink text-[15px] font-semibold leading-snug"
            numberOfLines={2}
          />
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
