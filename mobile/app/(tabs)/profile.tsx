import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Link } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { useAuthSession, signOut } from '../../src/auth/session';

export default function ProfileScreen() {
  const { t } = useTranslation();
  const { user, isPending } = useAuthSession();
  const [signingOut, setSigningOut] = useState(false);

  async function handleSignOut(): Promise<void> {
    if (signingOut) {
      return;
    }
    setSigningOut(true);
    try {
      await signOut();
    } finally {
      setSigningOut(false);
    }
  }

  if (isPending) {
    return <View className="bg-page flex-1" />;
  }

  if (!user) {
    return (
      <View className="bg-page flex-1 items-center justify-center gap-4 px-6">
        <Text className="text-ink text-xl font-semibold">{t('nav.profile')}</Text>
        <Link
          href="/sign-in"
          className="rounded-control bg-accent px-4 py-2 text-sm font-medium text-white"
          testID="profile-sign-in-link"
        >
          {t('auth.status.signIn')}
        </Link>
        <Link
          href="/sign-up"
          className="text-accent text-sm font-medium"
          testID="profile-sign-up-link"
        >
          {t('auth.status.signUp')}
        </Link>
      </View>
    );
  }

  return (
    <View className="bg-page flex-1 items-center justify-center gap-4 px-6">
      <Text className="text-ink text-xl font-semibold">{user.name}</Text>
      <Text className="text-muted text-sm">
        {t('auth.status.signedInAs', { email: user.email })}
      </Text>
      <Pressable
        className="rounded-control border-border border px-4 py-2 disabled:opacity-60"
        disabled={signingOut}
        onPress={() => void handleSignOut()}
        testID="profile-sign-out"
      >
        <Text className="text-ink text-sm font-medium">{t('auth.signOut')}</Text>
      </Pressable>
    </View>
  );
}
