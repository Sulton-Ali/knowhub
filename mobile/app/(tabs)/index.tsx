import type { ContentType } from '@knowhub/contracts';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, FlatList, RefreshControl, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { KnowHubApiError, useContentList } from '../../src/api/public';
import { ContentCard } from '../../src/components/ContentCard';
import { ErrorState } from '../../src/components/ErrorState';
import { TypeFilterChips } from '../../src/components/TypeFilterChips';

/** Home tab — the public content feed (docs/05-API.md § Content — public reads,
 * `GET /content`). No auth: this and the rest of `mobile/src/content/**` /
 * `mobile/src/api/public.ts` are public reads (Phase 8 M4). */
export default function HomeScreen() {
  const { t } = useTranslation();
  const [type, setType] = useState<ContentType | undefined>(undefined);
  const query = useContentList({ type });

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
          <Text className="text-ink text-2xl font-semibold">{t('content.feedTitle')}</Text>
          <Text className="text-muted text-sm">{t('content.feedSubtitle')}</Text>
        </View>
        <TypeFilterChips value={type} onChange={setType} />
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
          testID="content-list-error"
        />
      ) : items.length === 0 ? (
        <View className="flex-1 items-center justify-center gap-2 px-6" testID="content-list-empty">
          <Text className="text-ink text-sm font-semibold">{t('content.feedEmpty')}</Text>
          <Text className="text-muted text-center text-[13px]">{t('content.feedEmptyHint')}</Text>
        </View>
      ) : (
        <FlatList
          testID="content-list"
          data={items}
          keyExtractor={(item) => item.id}
          renderItem={({ item }) => <ContentCard item={item} />}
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
