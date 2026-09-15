import { useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, FlatList, Text, View } from 'react-native';

import { KnowHubApiError, useTeacher } from '../../src/api/public';
import { ContentCard } from '../../src/components/ContentCard';

/** `GET /teachers/{id}` — verified teacher profile plus their published content
 * (docs/05-API.md § Content — public reads). */
export default function TeacherProfileScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t } = useTranslation();
  const query = useTeacher(id);
  const teacher = query.data;

  const errorCode = query.isError
    ? query.error instanceof KnowHubApiError
      ? query.error.code
      : 'INTERNAL_ERROR'
    : null;

  if (query.isLoading) {
    return (
      <View className="bg-page flex-1 items-center justify-center">
        <ActivityIndicator />
      </View>
    );
  }

  if (errorCode || !teacher) {
    return (
      <View
        className="bg-page flex-1 items-center justify-center px-6"
        testID="teacher-profile-error"
      >
        <Text className="text-center text-sm text-red-900">
          {t(`errors.${errorCode ?? 'NOT_FOUND'}`)}
        </Text>
      </View>
    );
  }

  return (
    <FlatList
      className="bg-page flex-1"
      testID="teacher-profile-content"
      data={teacher.content.data}
      keyExtractor={(item) => item.id}
      renderItem={({ item }) => <ContentCard item={item} />}
      contentContainerStyle={{ padding: 16 }}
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
          <Text className="text-ink text-sm font-semibold">{t('teachers.noPublishedContent')}</Text>
          <Text className="text-muted text-center text-[13px]">
            {t('teachers.noPublishedContentHint')}
          </Text>
        </View>
      }
    />
  );
}
