import { Link, Stack, useLocalSearchParams } from 'expo-router';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Linking, Pressable, ScrollView, Text, View } from 'react-native';

import { KnowHubApiError, useCategories, useLibraryItem } from '../../src/api/public';
import { ErrorState } from '../../src/components/ErrorState';
import { firstParam } from '../../src/content/route-params';
import { flattenActiveCategories } from '../../src/taxonomy/flatten-categories';

/**
 * `GET /library/{id}` detail — title, description, metadata (source, author, published
 * year, content language, reachability), an external "Open link" button, and a link back
 * to the Library tab filtered by this item's category (docs/05-API.md § Library). A
 * native header (back button + title) is enabled per-screen, same as
 * `app/content/[slug].tsx` and `app/teachers/[id].tsx`.
 */
export default function LibraryDetailScreen() {
  const params = useLocalSearchParams<{ id: string | string[] }>();
  const id = firstParam(params.id);
  const { t } = useTranslation();
  const itemQuery = useLibraryItem(id);
  const item = itemQuery.data;
  const categoriesQuery = useCategories();
  const categories = useMemo(
    () => flattenActiveCategories(categoriesQuery.data?.data ?? []),
    [categoriesQuery.data],
  );
  const categoryName = item
    ? (categories.find((cat) => cat.id === item.categoryId)?.name ?? null)
    : null;

  const errorCode = itemQuery.isError
    ? itemQuery.error instanceof KnowHubApiError
      ? itemQuery.error.code
      : 'INTERNAL_ERROR'
    : null;

  return (
    <>
      <Stack.Screen options={{ headerShown: true, title: item?.title ?? '' }} />
      {itemQuery.isLoading ? (
        <View className="bg-page flex-1 items-center justify-center">
          <ActivityIndicator />
        </View>
      ) : errorCode !== null || !item ? (
        <ErrorState
          errorCode={errorCode ?? 'NOT_FOUND'}
          onRetry={() => void itemQuery.refetch()}
          testID="library-detail-error"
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
              {t(`library.itemType.${item.itemType}`)}
            </Text>
            <Text className="text-ink text-2xl font-semibold">{item.title}</Text>
            <Text className="text-muted text-base">{item.description}</Text>
          </View>

          <Pressable
            testID="library-open-link"
            onPress={() => void Linking.openURL(item.url)}
            className="rounded-control bg-accent items-center px-4 py-3"
          >
            <Text className="text-sm font-medium text-white">{t('library.openExternal')}</Text>
          </Pressable>

          <View className="border-subtle gap-3 border-t pt-4" testID="library-detail-metadata">
            {item.sourceName ? (
              <MetaRow label={t('library.sourceName')} value={item.sourceName} />
            ) : null}
            {item.authorName ? (
              <MetaRow label={t('library.authorName')} value={item.authorName} />
            ) : null}
            {item.publishedYear !== null ? (
              <MetaRow label={t('library.publishedYear')} value={String(item.publishedYear)} />
            ) : null}
            {item.contentLocale ? (
              <MetaRow
                label={t('library.contentLocale')}
                value={t(`common.languageSwitcher.${item.contentLocale}`)}
              />
            ) : null}
            <MetaRow
              label={t('library.isReachable')}
              value={
                item.isReachable === null
                  ? t('library.notChecked')
                  : item.isReachable
                    ? t('common.yes')
                    : t('common.no')
              }
            />
            <MetaRow
              label={t('library.filterCategory')}
              value={categoryName}
              href={{ pathname: '/library', params: { categoryId: item.categoryId } }}
            />
          </View>
        </ScrollView>
      )}
    </>
  );
}

function MetaRow({
  label,
  value,
  href,
}: {
  label: string;
  value: string | null;
  href?: Parameters<typeof Link>[0]['href'];
}) {
  if (value === null) {
    return null;
  }

  const content = (
    <View className="gap-0.5">
      <Text className="text-faint text-[11px] font-medium uppercase tracking-wide">{label}</Text>
      <Text className={href ? 'text-accent text-sm font-medium' : 'text-ink text-sm'}>{value}</Text>
    </View>
  );

  if (!href) {
    return content;
  }

  return (
    <Link href={href} asChild>
      <Pressable testID="library-category-link">{content}</Pressable>
    </Link>
  );
}
