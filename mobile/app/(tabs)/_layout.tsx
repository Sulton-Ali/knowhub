import { Tabs } from 'expo-router';
import { useTranslation } from 'react-i18next';

export default function TabsLayout() {
  const { t } = useTranslation();

  return (
    <Tabs screenOptions={{ headerShown: false }}>
      {/*
       * `packages/i18n` has no dedicated `nav.home` key (web's primary nav link is
       * "Content", not "Home" — see `nav.content`). Adding one is a `packages/i18n`
       * change, out of this task's `mobile/`-only file scope, so this one tab label
       * stays a literal string until a follow-up task adds the key.
       */}
      <Tabs.Screen name="index" options={{ title: 'Home' }} />
      <Tabs.Screen name="library" options={{ title: t('nav.library') }} />
      <Tabs.Screen name="search" options={{ title: t('nav.search') }} />
      <Tabs.Screen name="profile" options={{ title: t('nav.profile') }} />
    </Tabs>
  );
}
