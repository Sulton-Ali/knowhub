import { useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';
import { Link, router } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { resolveAuthErrorKey } from '../../src/auth/auth-error-code';
import { signInEmail } from '../../src/auth/session';

export default function SignInScreen() {
  const { t } = useTranslation();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);

  const canSubmit = email.trim().length > 0 && password.length > 0 && !submitting;

  async function submit(): Promise<void> {
    if (!canSubmit) {
      return;
    }
    setSubmitting(true);
    setErrorKey(null);
    try {
      await signInEmail({ email: email.trim(), password });
      // Sign-in is usually reached by tapping through from Profile, but a deep link or
      // a fresh app launch on this route has nothing to go back to.
      if (router.canGoBack()) {
        router.back();
      } else {
        router.replace('/(tabs)/profile');
      }
    } catch (error) {
      setErrorKey(resolveAuthErrorKey(error));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <View className="bg-page flex-1 justify-center px-6">
      <Text className="text-ink mb-6 text-2xl font-semibold">{t('auth.signIn.title')}</Text>

      <Text className="text-muted mb-1 text-sm font-medium">{t('auth.signIn.email')}</Text>
      <TextInput
        className="border-border bg-surface text-ink mb-4 rounded-control border px-3 py-2"
        autoCapitalize="none"
        autoComplete="email"
        keyboardType="email-address"
        value={email}
        onChangeText={setEmail}
        testID="sign-in-email"
      />

      <Text className="text-muted mb-1 text-sm font-medium">{t('auth.signIn.password')}</Text>
      <TextInput
        className="border-border bg-surface text-ink mb-4 rounded-control border px-3 py-2"
        autoCapitalize="none"
        autoComplete="password"
        secureTextEntry
        value={password}
        onChangeText={setPassword}
        testID="sign-in-password"
      />

      {errorKey ? (
        <Text className="mb-4 text-sm text-red-700" testID="sign-in-error">
          {t(errorKey)}
        </Text>
      ) : null}

      <Pressable
        className="rounded-control bg-accent items-center px-4 py-3 disabled:opacity-60"
        disabled={!canSubmit}
        onPress={() => void submit()}
        testID="sign-in-submit"
      >
        <Text className="text-sm font-medium text-white">{t('auth.signIn.submit')}</Text>
      </Pressable>

      <Link href="/sign-up" className="text-muted mt-6 text-center text-sm">
        {t('auth.signIn.noAccount')} {t('auth.signIn.signUpLink')}
      </Link>
    </View>
  );
}
