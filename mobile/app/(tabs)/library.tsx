import type { LibraryItemType } from '@knowhub/contracts';
import { useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, FlatList, RefreshControl, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { KnowHubApiError, useCategories, useLibraryList } from '../../src/api/public';
import { CategoryFilterChips } from '../../src/components/CategoryFilterChips';
import { ErrorState } from '../../src/components/ErrorState';
import { LibraryCard } from '../../src/components/LibraryCard';
import { LibraryTypeFilterChips } from '../../src/components/LibraryTypeFilterChips';
import { firstParam } from '../../src/content/route-params';
import { flattenActiveCategories } from '../../src/taxonomy/flatten-categories';

/**
 * Library tab — curated external links (docs/05-API.md § Library, `GET /library`). No
 * auth, same public-read pattern as the Home tab (Phase 8 M4). `categoryId` can arrive
 * as an initial route param — `app/library/[id].tsx`'s "category" link navigates here
 * with `?categoryId=` set, read once at mount (the same way a deep link seeds a filter,
 * not re-read on every param change since this is a tab root).
 */
export default function LibraryScreen() {
  const { t } = useTranslation();
  const params = useLocalSearchParams<{ categoryId?: string | string[] }>();
  const [itemType, setItemType] = useState<LibraryItemType | undefined>(undefined);
  const [categoryId, setCategoryId] = useState<string | undefined>(() =>
    firstParam(params.categoryId),
  );

  const query = useLibraryList({ itemType, categoryId });
  const categoriesQuery = useCategories();
  const categories = useMemo(
    () => flattenActiveCategories(categoriesQuery.data?.data ?? []),
    [categoriesQuery.data],
  );
  const categoryNameById = useMemo(
    () => new Map(categories.map((cat) => [cat.id, cat.name])),
    [categories],
  );

  const items = useMemo(() => query.data?.pages.flatMap((page) => page.data) ?? [], [query.data]);

  const errorCode = query.isError
    ? query.error instanceof KnowHubApiError
      ? query.error.code
      : 'INTERNAL_ERROR'
    : null;

  return (
    <SafeAreaView edges={['top']} className="bg-page flex-1">
      <View className="border-subtle gap-2 border-b pb-2">
        <View className="gap-1 px-4 pt-4">
          <Text className="text-ink text-2xl font-semibold">{t('library.listTitle')}</Text>
          <Text className="text-muted text-sm">{t('library.listSubtitle')}</Text>
        </View>
        <LibraryTypeFilterChips value={itemType} onChange={setItemType} />
        <CategoryFilterChips categories={categories} value={categoryId} onChange={setCategoryId} />
      </View>

      {query.isLoading ? (
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator />
          <Text className="text-muted mt-2 text-sm">{t('content.loading')}</Text>
        </View>
      ) : errorCode ? (
        <ErrorState
          errorCode={errorCode}
          onRetry={() => void query.refetch()}
          testID="library-list-error"
        />
      ) : items.length === 0 ? (
        <View className="flex-1 items-center justify-center gap-2 px-6" testID="library-list-empty">
          <Text className="text-ink text-sm font-semibold">{t('library.empty')}</Text>
          <Text className="text-muted text-center text-[13px]">{t('library.emptyHint')}</Text>
        </View>
      ) : (
        <FlatList
          testID="library-list"
          data={items}
          keyExtractor={(item) => item.id}
          renderItem={({ item }) => (
            <LibraryCard
              id={item.id}
              itemType={item.itemType}
              title={item.title}
              sourceName={item.sourceName}
              authorName={item.authorName}
              categoryName={categoryNameById.get(item.categoryId) ?? null}
              testID="library-card"
            />
          )}
          contentContainerStyle={{ padding: 16 }}
          refreshControl={
            <RefreshControl
              refreshing={query.isRefetching}
              onRefresh={() => void query.refetch()}
            />
          }
          onEndReachedThreshold={0.4}
          onEndReached={() => {
            if (query.hasNextPage && !query.isFetchingNextPage) {
              void query.fetchNextPage();
            }
          }}
          ListFooterComponent={
            query.isFetchingNextPage ? <ActivityIndicator className="my-4" /> : null
          }
        />
      )}
    </SafeAreaView>
  );
}
