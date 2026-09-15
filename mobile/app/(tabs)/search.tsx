import type { SearchContentResult, SearchLibraryResult } from '@knowhub/contracts';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import {
  KnowHubApiError,
  SEARCH_MIN_QUERY_LENGTH,
  useCategories,
  useSearch,
} from '../../src/api/public';
import { CategoryFilterChips } from '../../src/components/CategoryFilterChips';
import { ContentCard } from '../../src/components/ContentCard';
import { ErrorState } from '../../src/components/ErrorState';
import { LibraryCard } from '../../src/components/LibraryCard';
import { toContentListItem } from '../../src/search/to-content-list-item';
import { useDebouncedValue } from '../../src/search/use-debounced-value';
import { flattenActiveCategories } from '../../src/taxonomy/flatten-categories';

const SEARCH_DEBOUNCE_MS = 300;

function isContentResult(row: { kind: string }): row is SearchContentResult {
  return row.kind === 'content';
}

function isLibraryResult(row: { kind: string }): row is SearchLibraryResult {
  return row.kind === 'library';
}

/**
 * Search tab — `GET /search` across content and library (docs/05-API.md § Search,
 * ADR-002). The input is debounced 300ms (`useDebouncedValue`) before it reaches
 * `useSearch`, which itself only fires once the debounced text is `SEARCH_MIN_QUERY_LENGTH`+
 * characters — never calls Meilisearch directly, only ever this one API route. Results are
 * grouped into "Content"/"Library" sections; content hits reuse `ContentCard` via
 * `toContentListItem` (see that file for why an adapter, not a second card), library hits
 * reuse the compact `LibraryCard`. `meta.degraded` gets its own banner — docs/05-API.md §
 * Search: "the UI should say so rather than pretend" (phase-8/m7 review, MAJOR 1).
 */
export default function SearchScreen() {
  const { t } = useTranslation();
  const [draftQuery, setDraftQuery] = useState('');
  const [categoryId, setCategoryId] = useState<string | undefined>(undefined);
  const debouncedQuery = useDebouncedValue(draftQuery, SEARCH_DEBOUNCE_MS);
  const ready = debouncedQuery.trim().length >= SEARCH_MIN_QUERY_LENGTH;

  const query = useSearch(debouncedQuery, { categoryId });
  const categoriesQuery = useCategories();
  const categories = useMemo(
    () => flattenActiveCategories(categoriesQuery.data?.data ?? []),
    [categoriesQuery.data],
  );

  const contentResults = useMemo(
    () => query.data?.data.filter(isContentResult) ?? [],
    [query.data],
  );
  const libraryResults = useMemo(
    () => query.data?.data.filter(isLibraryResult) ?? [],
    [query.data],
  );
  const shownCount = contentResults.length + libraryResults.length;
  const totalHits = query.data?.meta.totalHits ?? null;

  const errorCode = query.isError
    ? query.error instanceof KnowHubApiError
      ? query.error.code
      : 'INTERNAL_ERROR'
    : null;

  return (
    <SafeAreaView edges={['top']} className="bg-page flex-1">
      <View className="border-subtle gap-3 border-b px-4 pb-3 pt-4">
        <Text className="text-ink text-2xl font-semibold">{t('search.title')}</Text>
        <View className="border-border flex-row items-center rounded-control border bg-surface px-3">
          <TextInput
            testID="search-input"
            value={draftQuery}
            onChangeText={setDraftQuery}
            placeholder={t('search.queryPlaceholder')}
            className="text-ink flex-1 py-2.5 text-base"
            autoCapitalize="none"
            autoCorrect={false}
          />
          {draftQuery.length > 0 ? (
            <Pressable
              testID="search-clear"
              onPress={() => setDraftQuery('')}
              hitSlop={8}
              accessibilityLabel={t('search.clearQuery')}
            >
              <Text
                className="text-muted px-1 text-lg"
                importantForAccessibility="no"
                accessibilityElementsHidden
              >
                ×
              </Text>
            </Pressable>
          ) : null}
        </View>
      </View>

      <CategoryFilterChips categories={categories} value={categoryId} onChange={setCategoryId} />

      {!ready ? (
        <View className="flex-1 items-center justify-center px-6" testID="search-idle">
          <Text className="text-muted text-center text-sm">{t('search.prompt')}</Text>
        </View>
      ) : query.isLoading ? (
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator />
          <Text className="text-muted mt-2 text-sm">{t('content.loading')}</Text>
        </View>
      ) : errorCode ? (
        <ErrorState
          errorCode={errorCode}
          onRetry={() => void query.refetch()}
          testID="search-error"
        />
      ) : (
        <>
          {query.data?.meta.degraded ? (
            <View className="bg-accent-subtle px-4 py-2.5" testID="search-degraded-banner">
              <Text className="text-accent text-[13px]">{t('search.degradedBanner')}</Text>
            </View>
          ) : null}
          {contentResults.length === 0 && libraryResults.length === 0 ? (
            <View className="flex-1 items-center justify-center gap-2 px-6" testID="search-empty">
              <Text className="text-ink text-sm font-semibold">{t('search.empty')}</Text>
              <Text className="text-muted text-center text-[13px]">{t('search.emptyHint')}</Text>
            </View>
          ) : (
            <ScrollView contentContainerStyle={{ padding: 16, gap: 16 }} testID="search-results">
              {totalHits !== null ? (
                <Text className="text-muted text-sm" testID="search-showing-count">
                  {t('search.showingCount', { count: shownCount, total: totalHits })}
                </Text>
              ) : null}
              {contentResults.length > 0 ? (
                <View className="gap-2" testID="search-results-content">
                  <Text className="text-ink text-lg font-semibold">{t('nav.content')}</Text>
                  {contentResults.map((row) => (
                    <ContentCard
                      key={row.id}
                      item={toContentListItem(row)}
                      showCover={false}
                      highlight={row.highlight}
                    />
                  ))}
                </View>
              ) : null}
              {libraryResults.length > 0 ? (
                <View className="gap-2" testID="search-results-library">
                  <Text className="text-ink text-lg font-semibold">{t('nav.library')}</Text>
                  {libraryResults.map((row) => (
                    <LibraryCard
                      key={row.id}
                      id={row.id}
                      itemType={row.itemType}
                      title={row.title}
                      highlight={row.highlight}
                      testID="search-library-card"
                    />
                  ))}
                </View>
              ) : null}
            </ScrollView>
          )}
        </>
      )}
    </SafeAreaView>
  );
}
