import { Stack, useLocalSearchParams } from 'expo-router';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, FlatList, RefreshControl, Text, View } from 'react-native';

import { KnowHubApiError, useContentList, useTeacher } from '../../src/api/public';
import { ContentCard } from '../../src/components/ContentCard';
import { ErrorState } from '../../src/components/ErrorState';
import { firstParam } from '../../src/content/route-params';

function toErrorCode(error: unknown): string {
  return error instanceof KnowHubApiError ? error.code : 'INTERNAL_ERROR';
}

/**
 * `GET /teachers/{id}` — verified teacher profile plus their published content
 * (docs/05-API.md § Content — public reads). The profile call's own embedded `content`
 * page is used only to know the profile exists; the actual list is fetched separately
 * via `useContentList({ authorId: id })` — the SAME infinite-cursor query the Home feed
 * uses — because `GET /teachers/{id}` itself only ever takes a `limit`, no `cursor`
 * (confirmed by reading `TeachersPublicController.byId`), so it cannot honour
 * `meta.hasMore` beyond a first page on its own (phase-8/m4 review, MINOR 11).
 */
export default function TeacherProfileScreen() {
  const params = useLocalSearchParams<{ id: string | string[] }>();
  const id = firstParam(params.id);
  const { t } = useTranslation();
  const teacherQuery = useTeacher(id);
  const teacher = teacherQuery.data;
  const contentQuery = useContentList(
    { authorId: id },
    { enabled: id !== undefined && id.length > 0 },
  );

  const items = useMemo(
    () => contentQuery.data?.pages.flatMap((page) => page.data) ?? [],
    [contentQuery.data],
  );

  // The profile (`teacherQuery`) failing is the primary error; a healthy profile whose
  // content list fails (e.g. an invalid `authorId` — `useContentList`'s own
  // `contentListQuerySchema` check, phase-8/m4 review round 3) still needs a visible
  // error rather than a silently-empty "no content" state.
  const errorCode = teacherQuery.isError
    ? toErrorCode(teacherQuery.error)
    : contentQuery.isError
      ? toErrorCode(contentQuery.error)
      : null;

  return (
    <>
      <Stack.Screen options={{ headerShown: true, title: teacher?.displayName ?? '' }} />
      {teacherQuery.isLoading ? (
        <View className="bg-page flex-1 items-center justify-center">
          <ActivityIndicator />
        </View>
      ) : errorCode !== null || !teacher ? (
        <ErrorState
          errorCode={errorCode ?? 'NOT_FOUND'}
          onRetry={() => {
            void teacherQuery.refetch();
            void contentQuery.refetch();
          }}
          testID="teacher-profile-error"
        />
      ) : (
        <FlatList
          className="bg-page flex-1"
          testID="teacher-profile-content"
          data={items}
          keyExtractor={(item) => item.id}
          renderItem={({ item }) => <ContentCard item={item} />}
          contentContainerStyle={{ padding: 16 }}
          refreshControl={
            <RefreshControl
              refreshing={contentQuery.isRefetching}
              onRefresh={() => void contentQuery.refetch()}
            />
          }
          onEndReachedThreshold={0.4}
          onEndReached={() => {
            if (contentQuery.hasNextPage && !contentQuery.isFetchingNextPage) {
              void contentQuery.fetchNextPage();
            }
          }}
          ListFooterComponent={
            contentQuery.isFetchingNextPage ? <ActivityIndicator className="my-4" /> : null
          }
          ListHeaderComponent={
            <View className="border-subtle mb-6 gap-1.5 border-b pb-6">
              <Text className="text-ink text-2xl font-semibold">{teacher.displayName}</Text>
              {teacher.headline ? (
                <Text className="text-muted text-base">{teacher.headline}</Text>
              ) : null}
              <Text className="text-faint text-sm">
                {t('teachers.followerCount', { count: teacher.followerCount })}
              </Text>
              <Text className="text-ink mt-4 text-lg font-semibold">
                {t('teachers.publishedContent')}
              </Text>
            </View>
          }
          ListEmptyComponent={
            <View className="items-center gap-2 py-16" testID="teacher-profile-empty">
              <Text className="text-ink text-sm font-semibold">
                {t('teachers.noPublishedContent')}
              </Text>
              <Text className="text-muted text-center text-[13px]">
                {t('teachers.noPublishedContentHint')}
              </Text>
            </View>
          }
        />
      )}
    </>
  );
}
