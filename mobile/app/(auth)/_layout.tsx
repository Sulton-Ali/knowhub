import { Stack } from 'expo-router';
import { useTranslation } from 'react-i18next';

/**
 * Its own (nested) navigator — unlike the root `Stack` (`app/_layout.tsx`, which sets
 * `headerShown: false` globally), this one keeps the default header shown, so sign-in
 * and sign-up get a back affordance for free.
 */
export default function AuthLayout() {
  const { t } = useTranslation();

  return (
    <Stack>
      <Stack.Screen name="sign-in" options={{ title: t('auth.signIn.title') }} />
      <Stack.Screen name="sign-up" options={{ title: t('auth.signUp.title') }} />
    </Stack>
  );
}
