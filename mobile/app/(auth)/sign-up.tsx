import { useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';
import { Link } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { resolveAuthErrorKey } from '../../src/auth/auth-error-code';
import { signUpEmail } from '../../src/auth/session';

export default function SignUpScreen() {
  const { t } = useTranslation();

  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [completed, setCompleted] = useState(false);

  const canSubmit =
    firstName.trim().length > 0 &&
    lastName.trim().length > 0 &&
    email.trim().length > 0 &&
    password.length >= 8 &&
    !submitting;

  async function submit(): Promise<void> {
    if (!canSubmit) {
      return;
    }
    setSubmitting(true);
    setErrorKey(null);
    try {
      await signUpEmail({
        email: email.trim(),
        password,
        firstName: firstName.trim(),
        lastName: lastName.trim(),
      });
      setCompleted(true);
    } catch (error) {
      setErrorKey(resolveAuthErrorKey(error));
    } finally {
      setSubmitting(false);
    }
  }

  if (completed) {
    return (
      <View className="bg-page flex-1 justify-center px-6">
        <Text className="text-ink mb-4 text-center text-base" testID="sign-up-success">
          {t('auth.signUp.success')}
        </Text>
        <Link href="/sign-in" className="text-accent text-center text-sm font-medium">
          {t('auth.signIn.title')}
        </Link>
      </View>
    );
  }

  return (
    <View className="bg-page flex-1 justify-center px-6">
      <Text className="text-ink mb-6 text-2xl font-semibold">{t('auth.signUp.title')}</Text>

      <Text className="text-muted mb-1 text-sm font-medium">{t('auth.signUp.firstName')}</Text>
      <TextInput
        className="border-border bg-surface text-ink mb-4 rounded-control border px-3 py-2"
        autoComplete="given-name"
        value={firstName}
        onChangeText={setFirstName}
        testID="sign-up-first-name"
      />

      <Text className="text-muted mb-1 text-sm font-medium">{t('auth.signUp.lastName')}</Text>
      <TextInput
        className="border-border bg-surface text-ink mb-4 rounded-control border px-3 py-2"
        autoComplete="family-name"
        value={lastName}
        onChangeText={setLastName}
        testID="sign-up-last-name"
      />

      <Text className="text-muted mb-1 text-sm font-medium">{t('auth.signUp.email')}</Text>
      <TextInput
        className="border-border bg-surface text-ink mb-4 rounded-control border px-3 py-2"
        autoCapitalize="none"
        autoComplete="email"
        keyboardType="email-address"
        value={email}
        onChangeText={setEmail}
        testID="sign-up-email"
      />

      <Text className="text-muted mb-1 text-sm font-medium">{t('auth.signUp.password')}</Text>
      <TextInput
        className="border-border bg-surface text-ink mb-4 rounded-control border px-3 py-2"
        autoCapitalize="none"
        autoComplete="password-new"
        secureTextEntry
        value={password}
        onChangeText={setPassword}
        testID="sign-up-password"
      />

      {errorKey ? (
        <Text className="mb-4 text-sm text-red-700" testID="sign-up-error">
          {t(errorKey)}
        </Text>
      ) : null}

      <Pressable
        className="rounded-control bg-accent items-center px-4 py-3 disabled:opacity-60"
        disabled={!canSubmit}
        onPress={() => void submit()}
        testID="sign-up-submit"
      >
        <Text className="text-sm font-medium text-white">{t('auth.signUp.submit')}</Text>
      </Pressable>

      <Link href="/sign-in" className="text-muted mt-6 text-center text-sm">
        {t('auth.signUp.hasAccount')} {t('auth.signUp.signInLink')}
      </Link>
    </View>
  );
}
