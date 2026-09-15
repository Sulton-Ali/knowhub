import { useTranslation } from 'react-i18next';
import { Pressable, Text, View } from 'react-native';

/** Shared error block — translated `error.code` message plus a retry button that
 * re-runs the failed query (`onRetry`, typically a TanStack Query `refetch`)
 * (phase-8/m4 review, MINOR 10). Used by the Home feed, content detail and teacher
 * profile screens alike. */
export function ErrorState({
  errorCode,
  onRetry,
  testID,
}: {
  errorCode: string;
  onRetry: () => void;
  testID?: string;
}) {
  const { t } = useTranslation();
  return (
    <View className="flex-1 items-center justify-center gap-3 px-6" testID={testID}>
      <Text className="text-center text-sm text-red-900">{t(`errors.${errorCode}`)}</Text>
      <Pressable
        onPress={onRetry}
        className="rounded-control bg-accent px-4 py-2"
        testID={testID ? `${testID}-retry` : undefined}
      >
        <Text className="text-sm font-medium text-white">{t('common.retry')}</Text>
      </Pressable>
    </View>
  );
}
