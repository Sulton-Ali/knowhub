import { useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';
import { Link, router } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { resolveAuthErrorKey } from '../../src/auth/auth-error-code';
import { signUpEmail } from '../../src/auth/session';
import { WEB_URL } from '../../src/config';

export default function SignUpScreen() {
  const { t } = useTranslation();

  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [dateOfBirth, setDateOfBirth] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);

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
        ...(dateOfBirth.trim() ? { dateOfBirth: dateOfBirth.trim() } : {}),
        // Mobile has no verify-email screen of its own — sign-up auto-signs-in
        // (`requireEmailVerification: false`, backend/src/auth/create-better-auth.ts),
        // so this link only matters if the user later taps it from their inbox; it
        // opens the web app's verify-email page (Phase 8 M4 reads the same `webUrl`
        // config key).
        callbackURL: `${WEB_URL}/auth/verify-email`,
      });
      // Signed in already (auto-sign-in on sign-up) — Profile shows the "check your
      // email to verify" notice itself while `emailVerified` is false, so there is
      // nothing left to show on this screen.
      router.replace('/(tabs)/profile');
    } catch (error) {
      setErrorKey(resolveAuthErrorKey(error));
    } finally {
      setSubmitting(false);
    }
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

      <Text className="text-muted mb-1 text-sm font-medium">{t('auth.signUp.dateOfBirth')}</Text>
      <TextInput
        className="border-border bg-surface text-ink mb-4 rounded-control border px-3 py-2"
        placeholder="YYYY-MM-DD"
        keyboardType="numbers-and-punctuation"
        value={dateOfBirth}
        onChangeText={setDateOfBirth}
        testID="sign-up-date-of-birth"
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
