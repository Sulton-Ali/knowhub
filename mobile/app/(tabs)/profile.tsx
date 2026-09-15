import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Link } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { resolveAuthErrorKey } from '../../src/auth/auth-error-code';
import { useAuthSession, signOut } from '../../src/auth/session';

export default function ProfileScreen() {
  const { t } = useTranslation();
  const { user, isPending } = useAuthSession();
  const [signingOut, setSigningOut] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);

  async function handleSignOut(): Promise<void> {
    if (signingOut) {
      return;
    }
    setSigningOut(true);
    setErrorKey(null);
    try {
      await signOut();
    } catch (error) {
      // The credential is already dropped either way (`session.ts`'s `signOut` clears
      // it in a `finally`) — this only surfaces the server-side failure to the user.
      setErrorKey(resolveAuthErrorKey(error));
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
      {!user.emailVerified ? (
        <Text className="text-center text-sm text-amber-700" testID="profile-verify-email-notice">
          {t('auth.signUp.success')}
        </Text>
      ) : null}
      {errorKey ? (
        <Text className="text-sm text-red-700" testID="profile-sign-out-error">
          {t(errorKey)}
        </Text>
      ) : null}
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
