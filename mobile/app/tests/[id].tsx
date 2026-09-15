import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Pressable, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AttemptsApiError, useStartAttempt } from '../../src/api/attempts';
import { useAuthSession } from '../../src/auth/session';
import { ErrorState } from '../../src/components/ErrorState';
import { firstParam } from '../../src/content/route-params';

/**
 * `/tests/:id` — test intro: a Start button that calls `POST /tests/{testId}/attempts`.
 *
 * **No detail fetch here, on purpose** — see `mobile/src/api/attempts.ts`'s top-of-file
 * comment: `docs/05-API.md` has no public `GET /tests/{id}`, and no endpoint reachable
 * before starting ever returns a test's `title`/`description`/`timeLimitSeconds`/
 * `passScorePercent` to a student. `title` is therefore an optional `?title=` param this
 * screen's caller already knows (e.g. a content item or learning-path item that links
 * here) — best-effort display only, never parsed or trusted as anything but a label. When
 * absent, `testIntro.fallbackTitle` renders instead. Question count, time limit and pass/
 * fail are first knowable once the paper loads, on `/attempts/[id]`.
 *
 * `web/`'s own `attempt-start.component.ts` confirms there is no richer intro screen to
 * mirror: it starts the attempt directly from whatever route linked to it, with no detail
 * screen at all. This screen is a deliberately honest superset of that — a title plus a
 * Start button — not an invented one.
 *
 * Sign-in gate: `useAuthSession()` is checked BEFORE calling start, so an unauthenticated
 * tap never wastes a round trip on a guaranteed `401` — it pushes `/sign-in` instead
 * (`app/(auth)/sign-in.tsx`, out of this task's scope, unmodified). That screen's own
 * `router.back()` on success returns here by construction, since this screen `push`es
 * rather than `replace`s. A `401` that still reaches `useStartAttempt` (a session that
 * died between mount and tap) is handled the same way, as a fallback.
 */
export default function TestIntroScreen() {
  const params = useLocalSearchParams<{ id: string | string[]; title?: string | string[] }>();
  const testId = firstParam(params.id) ?? '';
  const passedTitle = firstParam(params.title);
  const { t } = useTranslation();
  const { user, isPending: sessionPending } = useAuthSession();
  const startMutation = useStartAttempt(testId);
  const [startErrorCode, setStartErrorCode] = useState<string | null>(null);

  const title = passedTitle && passedTitle.length > 0 ? passedTitle : t('testIntro.fallbackTitle');

  async function handleStart(): Promise<void> {
    if (testId.length === 0 || sessionPending || startMutation.isPending) {
      return;
    }
    if (!user) {
      router.push('/sign-in');
      return;
    }
    setStartErrorCode(null);
    try {
      const attempt = await startMutation.mutateAsync();
      // A write, not a refreshable read — `replace` so the back stack cannot land on
      // this screen again and re-trigger a second start (mirrors `web/`'s
      // `attempt-start.component.ts`'s `replaceUrl: true`).
      router.replace({ pathname: '/attempts/[id]', params: { id: attempt.attemptId } });
    } catch (error) {
      const code = error instanceof AttemptsApiError ? error.code : 'INTERNAL_ERROR';
      if (code === 'UNAUTHENTICATED') {
        router.push('/sign-in');
        return;
      }
      setStartErrorCode(code);
    }
  }

  if (testId.length === 0) {
    return <ErrorState errorCode="NOT_FOUND" onRetry={() => undefined} testID="test-intro-error" />;
  }

  return (
    <SafeAreaView edges={['bottom']} className="bg-page flex-1">
      <Stack.Screen options={{ headerShown: true, title }} />
      <ScrollView contentContainerStyle={{ flexGrow: 1, padding: 16, gap: 16 }}>
        <View className="gap-2">
          <Text className="text-ink text-2xl font-semibold" testID="test-intro-title">
            {title}
          </Text>
          <Text className="text-muted text-sm">{t('testIntro.detailsNote')}</Text>
        </View>

        {startErrorCode ? (
          <ErrorState
            errorCode={startErrorCode}
            onRetry={() => void handleStart()}
            testID="test-intro-error"
          />
        ) : null}

        <Pressable
          className="rounded-control bg-accent items-center px-4 py-3 disabled:opacity-60"
          disabled={startMutation.isPending || sessionPending}
          onPress={() => void handleStart()}
          testID="test-intro-start"
        >
          {startMutation.isPending ? (
            <ActivityIndicator color="white" />
          ) : (
            <Text className="text-sm font-medium text-white">{t('testIntro.startButton')}</Text>
          )}
        </Pressable>
      </ScrollView>
    </SafeAreaView>
  );
}
