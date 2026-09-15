import { Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

export default function HomeScreen() {
  const { t } = useTranslation();

  return (
    <View className="bg-page flex-1 items-center justify-center px-6">
      <Text className="text-ink text-3xl font-semibold">{t('common.appName')}</Text>
      <Text className="text-muted mt-3 text-center text-base">{t('home.heroSubtitle')}</Text>
    </View>
  );
}
