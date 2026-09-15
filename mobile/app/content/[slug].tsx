import type { ContentType } from '@knowhub/contracts';
import type { I18nLocale } from '@knowhub/i18n';
import { Link, Stack, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, ScrollView, Text, View } from 'react-native';

import { KnowHubApiError, useContent, useRelated } from '../../src/api/public';
import { ContentCard } from '../../src/components/ContentCard';
import { ContentCoverImage } from '../../src/components/ContentCoverImage';
import { ErrorState } from '../../src/components/ErrorState';
import { GalleryPager } from '../../src/components/GalleryPager';
import { PostBodyWebView } from '../../src/components/PostBodyWebView';
import { VideoEmbedWebView } from '../../src/components/VideoEmbedWebView';
import { firstParam } from '../../src/content/route-params';
import { buildPrivacyVideoEmbedUrl } from '../../src/content/video-embed-url';

const TYPE_LABEL_KEY: Record<ContentType, string> = {
  post: 'content.typePost',
  video: 'content.typeVideo',
  photo_gallery: 'content.typeGallery',
};

/** `GET /content/{slug}` detail — title, author link (no name on this payload, see
 * `ContentCard`'s comment), date, cover, then the type-specific body: post → WebView
 * (ADR-005 trusted `bodyHtml`), video → privacy-mode embed, photo_gallery → pager.
 * Related items load once the item itself resolves (needs its `id`). A native header
 * (back button + title) is enabled per-screen via `<Stack.Screen>` — the root layout
 * hides it by default for the tab screens. */
export default function ContentDetailScreen() {
  const params = useLocalSearchParams<{ slug: string | string[] }>();
  const slug = firstParam(params.slug);
  const { t } = useTranslation();
  const contentQuery = useContent(slug);
  const item = contentQuery.data;
  const relatedQuery = useRelated(item?.id);

  const errorCode = contentQuery.isError
    ? contentQuery.error instanceof KnowHubApiError
      ? contentQuery.error.code
      : 'INTERNAL_ERROR'
    : null;

  const embedUrl =
    item?.type === 'video' ? buildPrivacyVideoEmbedUrl(item.videoProvider, item.videoId) : null;
  const relatedItems = relatedQuery.data?.data ?? [];

  return (
    <>
      <Stack.Screen options={{ headerShown: true, title: item?.title ?? '' }} />
      {contentQuery.isLoading ? (
        <View className="bg-page flex-1 items-center justify-center">
          <ActivityIndicator />
        </View>
      ) : errorCode !== null || !item ? (
        <ErrorState
          errorCode={errorCode ?? 'NOT_FOUND'}
          onRetry={() => void contentQuery.refetch()}
          testID="content-detail-error"
        />
      ) : (
        <ScrollView className="bg-page flex-1" contentContainerStyle={{ padding: 16, gap: 16 }}>
          {item.translationFallback ? (
            <View className="rounded-control bg-accent-subtle px-3 py-2">
              <Text className="text-accent text-xs">{t('content.translationFallback')}</Text>
            </View>
          ) : null}

          <View className="gap-2">
            <Text className="text-accent text-xs font-semibold uppercase tracking-wide">
              {t(TYPE_LABEL_KEY[item.type])}
            </Text>
            <Text className="text-ink text-2xl font-semibold">{item.title}</Text>
            {item.summary ? <Text className="text-muted text-base">{item.summary}</Text> : null}
            <View className="flex-row items-center gap-3">
              {item.publishedAt ? (
                <Text className="text-faint text-xs">
                  {t('content.publishedOn')} {new Date(item.publishedAt).toLocaleDateString()}
                </Text>
              ) : null}
              <Link href={{ pathname: '/teachers/[id]', params: { id: item.authorId } }} asChild>
                <Text className="text-accent text-xs font-medium">{t('content.authorLink')}</Text>
              </Link>
            </View>
          </View>

          {item.cover ? (
            <ContentCoverImage cover={item.cover} type={item.type} aspectRatio={2} />
          ) : null}

          {item.type === 'video' && embedUrl ? <VideoEmbedWebView embedUrl={embedUrl} /> : null}

          {item.gallery.length > 0 ? (
            <GalleryPager images={item.gallery} locale={item.locale as I18nLocale} />
          ) : item.type === 'photo_gallery' ? (
            <View className="border-border items-center justify-center rounded-card border border-dashed px-6 py-16">
              <Text className="text-ink text-sm font-medium">
                {t('content.galleryPlaceholderTitle')}
              </Text>
              <Text className="text-muted mt-2 text-center text-sm">
                {t('content.galleryPlaceholderBody')}
              </Text>
            </View>
          ) : null}

          {item.type === 'post' || item.bodyHtml ? (
            <PostBodyWebView bodyHtml={item.bodyHtml} />
          ) : null}

          {relatedItems.length > 0 ? (
            <View className="gap-3" testID="content-related">
              <Text className="text-ink text-lg font-semibold">{t('content.relatedTitle')}</Text>
              {relatedItems.map((row) => (
                <ContentCard key={row.id} item={row} />
              ))}
            </View>
          ) : null}
        </ScrollView>
      )}
    </>
  );
}
