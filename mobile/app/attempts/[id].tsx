import { TEXT_ANSWER_MAX_LENGTH, type AttemptQuestion } from '@knowhub/contracts';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Alert, Pressable, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import {
  AttemptsApiError,
  useAttempt,
  useSaveAnswer,
  useSubmitAttempt,
} from '../../src/api/attempts';
import type { AnswerDraft } from '../../src/attempts/answer-save-queue';
import {
  attemptClockSkewMs,
  attemptRemainingMs,
  COUNTDOWN_DANGER_MS,
  formatRemaining,
} from '../../src/attempts/attempt-clock';
import { AnswerCard } from '../../src/attempts/answer-card';
import { createDebouncedAutosave } from '../../src/attempts/debounced-autosave';
import { ErrorState } from '../../src/components/ErrorState';
import { firstParam } from '../../src/content/route-params';

/** How long typing settles before a `short_answer` draft is queued — same window
 * `web/`'s `take-attempt.component.ts` uses. */
const TEXT_AUTOSAVE_DELAY_MS = 800;
const COUNTDOWN_TICK_MS = 1_000;
const EMPTY_DRAFT: AnswerDraft = { selectedOptionIds: [], textAnswer: null };

/** Codes that mean the paper is closed and no further write will ever be accepted. Both
 * arrive from the server, never from the countdown: `410` past the deadline, `409` once
 * the attempt is no longer `in_progress` (`docs/05-API.md` § Assessment — taking a
 * test). */
const ATTEMPT_CLOSED_CODES: readonly string[] = [
  'ATTEMPT_DEADLINE_PASSED',
  'ATTEMPT_NOT_IN_PROGRESS',
];

/**
 * `/attempts/:id` — take (or resume) a test.
 *
 * Resume is the only load path, including the first render right after start: `GET
 * /attempts/{attemptId}` (`useAttempt`) returns the identical frozen paper, in the
 * identical order, with the answers already recorded and the true remaining time.
 * Killing the app mid-attempt and reopening this route therefore restores the same paper
 * by construction, not by luck — nothing about the paper is held in client storage.
 *
 * The countdown (`../../src/attempts/attempt-clock.ts`) is **display only**. It never
 * gates a write: the server re-checks `deadline_at` on every answer write and on submit,
 * and its verdict — `410 ATTEMPT_DEADLINE_PASSED` — is what closes this screen. When the
 * countdown reaches zero the paper stays editable and submittable on purpose; auto-
 * submitting or disabling inputs here would let the DEVICE clock decide when a student's
 * exam ends, which AGENTS.md hard rule 4 forbids.
 *
 * Nothing here reads or stores `isCorrect`, a correct answer or an explanation. None of
 * those exist before grading, and the submit response's `review` is deliberately dropped
 * rather than cached — the review screen (`./[id]/review.tsx`) re-reads it from `GET
 * /attempts/{id}/review`.
 */
export default function TakeAttemptScreen() {
  const params = useLocalSearchParams<{ id: string | string[] }>();
  const attemptId = firstParam(params.id) ?? '';
  const { t } = useTranslation();

  const attemptQuery = useAttempt(attemptId.length > 0 ? attemptId : undefined);

  const [answers, setAnswers] = useState<Record<string, AnswerDraft>>({});
  const [currentIndex, setCurrentIndex] = useState(0);
  const [skewMs, setSkewMs] = useState(0);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [attemptClosedCode, setAttemptClosedCode] = useState<string | null>(null);
  const [unsavedBlocked, setUnsavedBlocked] = useState(false);
  const [submitErrorCode, setSubmitErrorCode] = useState<string | null>(null);
  /** True forever once any write — autosave or submit — has hit `401 UNAUTHENTICATED`.
   * Monotonic on purpose, same reasoning as `web/`'s `sessionExpired` signal: a submit
   * right after an autosave 401 must not race the redirect by resetting this. */
  const [sessionExpired, setSessionExpired] = useState(false);
  /**
   * Re-entrancy guard for `doSubmit` — a plain ref, not `useState`, because it must be
   * readable-and-settable SYNCHRONOUSLY, before any `await`: two confirmed submit taps
   * fired back to back both read `submitMutation.isPending === false` (it only flips
   * once the mutation's own fetch starts, well after `flushText()`/`settle()` have
   * already run, which can take real time offline) — `useState` would lag the same way.
   * Set as the very first statement inside the guard, mirroring `web/`'s
   * `take-attempt.component.ts` (a `signal`, which — unlike React state — also updates
   * synchronously).
   */
  const submittingRef = useRef(false);

  const saveQueue = useSaveAnswer(attemptId, (code) => {
    if (code === 'UNAUTHENTICATED') {
      setSessionExpired(true);
      router.push('/sign-in');
      return;
    }
    if (ATTEMPT_CLOSED_CODES.includes(code)) {
      setAttemptClosedCode(code);
    }
  });
  const submitMutation = useSubmitAttempt(attemptId);

  // Rebuilds the whole screen from the server's copy — the resume path. `attemptQuery.data`
  // only changes reference on an actual (re)fetch, so this does not reset the current
  // question on every render.
  useEffect(() => {
    const data = attemptQuery.data;
    if (!data) {
      return;
    }
    const drafts: Record<string, AnswerDraft> = {};
    for (const answer of data.answers) {
      drafts[answer.attemptQuestionId] = {
        selectedOptionIds: [...answer.selectedOptionIds],
        textAnswer: answer.textAnswer,
      };
    }
    setAnswers(drafts);
    setCurrentIndex(0);
    setSkewMs(attemptClockSkewMs(data.serverTime, Date.now()));
    setNowMs(Date.now());
    setAttemptClosedCode(null);
  }, [attemptQuery.data]);

  useEffect(() => {
    const ticker = setInterval(() => setNowMs(Date.now()), COUNTDOWN_TICK_MS);
    return () => clearInterval(ticker);
  }, []);

  useEffect(() => {
    if (!attemptQuery.isError) {
      return;
    }
    const code =
      attemptQuery.error instanceof AttemptsApiError ? attemptQuery.error.code : 'INTERNAL_ERROR';
    if (code === 'UNAUTHENTICATED') {
      router.push('/sign-in');
    }
  }, [attemptQuery.isError, attemptQuery.error]);

  // `saveQueue.enqueue` and `answers` are read through refs from inside the debounced
  // callback below, so the debounce timer (created once) never closes over a stale
  // render — see the same pattern's rationale in `../../src/attempts/answer-save-queue.ts`.
  const enqueueRef = useRef(saveQueue.enqueue);
  enqueueRef.current = saveQueue.enqueue;
  const answersRef = useRef(answers);
  answersRef.current = answers;
  const pendingTextQuestionIdRef = useRef<string | null>(null);
  const textAutosaveRef = useRef(
    createDebouncedAutosave(TEXT_AUTOSAVE_DELAY_MS, async () => {
      const questionId = pendingTextQuestionIdRef.current;
      pendingTextQuestionIdRef.current = null;
      if (questionId !== null) {
        enqueueRef.current(questionId, answersRef.current[questionId] ?? EMPTY_DRAFT);
      }
    }),
  );

  const questions = useMemo<readonly AttemptQuestion[]>(
    () => attemptQuery.data?.questions ?? [],
    [attemptQuery.data],
  );
  const currentQuestion = questions[currentIndex] ?? null;

  const remainingMs = useMemo(
    () => attemptRemainingMs(attemptQuery.data?.deadlineAt ?? null, nowMs, skewMs),
    [attemptQuery.data?.deadlineAt, nowMs, skewMs],
  );
  const remainingLabel = remainingMs === null ? null : formatRemaining(remainingMs);
  const countdownDanger = remainingMs !== null && remainingMs < COUNTDOWN_DANGER_MS;
  /** Display only, like the rest of the countdown — nothing branches on this except the
   * banner below. The paper stays fully editable and submittable at zero (AGENTS.md
   * hard rule 4); the server's own `410 ATTEMPT_DEADLINE_PASSED` is what actually closes
   * it, via `onTerminalFailure`/`doSubmit`'s catch above. */
  const timeUp = remainingMs === 0;

  function draftFor(question: AttemptQuestion): AnswerDraft {
    return answers[question.attemptQuestionId] ?? EMPTY_DRAFT;
  }
  function isAnswered(question: AttemptQuestion): boolean {
    const draft = draftFor(question);
    return draft.selectedOptionIds.length > 0 || (draft.textAnswer ?? '').trim().length > 0;
  }
  const answeredCount = questions.filter(isAnswered).length;

  function setDraft(question: AttemptQuestion, draft: AnswerDraft): void {
    setAnswers((current) => ({ ...current, [question.attemptQuestionId]: draft }));
    saveQueue.enqueue(question.attemptQuestionId, draft);
  }
  function selectOnlyOption(question: AttemptQuestion, optionId: string): void {
    setDraft(question, { selectedOptionIds: [optionId], textAnswer: null });
  }
  function toggleOption(question: AttemptQuestion, optionId: string): void {
    const selected = draftFor(question).selectedOptionIds;
    const next = selected.includes(optionId)
      ? selected.filter((id) => id !== optionId)
      : [...selected, optionId];
    setDraft(question, { selectedOptionIds: next, textAnswer: null });
  }
  function onTextInput(question: AttemptQuestion, value: string): void {
    // `short_answer` freezes no options, so `selectedOptionIds` must stay empty. The
    // clamp mirrors the server's `TEXT_ANSWER_MAX_LENGTH` so an over-long body never
    // becomes a guaranteed `400` that would block submit.
    const draft: AnswerDraft = {
      selectedOptionIds: [],
      textAnswer: value.slice(0, TEXT_ANSWER_MAX_LENGTH),
    };
    setAnswers((current) => ({ ...current, [question.attemptQuestionId]: draft }));
    pendingTextQuestionIdRef.current = question.attemptQuestionId;
    textAutosaveRef.current.schedule();
  }
  function flushText(): Promise<void> {
    return textAutosaveRef.current.flush();
  }
  function goTo(index: number): void {
    if (index < 0 || index >= questions.length) {
      return;
    }
    void flushText();
    setCurrentIndex(index);
  }

  function confirmSubmit(): void {
    Alert.alert(t('attempt.submitConfirmTitle'), t('attempt.submitConfirmMessage'), [
      { text: t('common.no'), style: 'cancel' },
      { text: t('common.yes'), onPress: () => void doSubmit() },
    ]);
  }

  async function doSubmit(): Promise<void> {
    if (submittingRef.current || sessionExpired) {
      return;
    }
    submittingRef.current = true;
    try {
      setUnsavedBlocked(false);
      setSubmitErrorCode(null);
      // Anything typed but not yet queued goes out first, then the queue gets one more
      // pass, so submit never grades a paper the server has not fully received.
      await flushText();
      saveQueue.retryNow();
      await saveQueue.settle();
      if (saveQueue.hasUnsaved()) {
        setUnsavedBlocked(true);
        return;
      }
      try {
        // The graded body is deliberately not kept: the review screen re-reads `GET
        // /attempts/{id}/review`, so no answer key ever lands in this screen's state.
        await submitMutation.mutateAsync();
        router.replace({ pathname: '/attempts/[id]/review', params: { id: attemptId } });
      } catch (error) {
        const code = error instanceof AttemptsApiError ? error.code : 'INTERNAL_ERROR';
        if (code === 'UNAUTHENTICATED') {
          setSessionExpired(true);
          router.push('/sign-in');
        } else if (ATTEMPT_CLOSED_CODES.includes(code)) {
          setAttemptClosedCode(code);
        } else {
          setSubmitErrorCode(code);
        }
      }
    } finally {
      submittingRef.current = false;
    }
  }

  function retrySaves(): void {
    saveQueue.retryNow();
  }

  if (attemptId.length === 0) {
    return <ErrorState errorCode="NOT_FOUND" onRetry={() => undefined} testID="attempt-error" />;
  }

  if (attemptQuery.isLoading) {
    return (
      <View className="bg-page flex-1 items-center justify-center">
        <ActivityIndicator />
        <Text className="text-muted mt-2 text-sm">{t('attempt.loading')}</Text>
      </View>
    );
  }

  if (attemptClosedCode !== null) {
    return (
      <SafeAreaView edges={['bottom']} className="bg-page flex-1">
        <Stack.Screen options={{ headerShown: true, title: t('attempt.closedTitle') }} />
        <View className="flex-1 items-center justify-center gap-4 px-6" testID="attempt-closed">
          <Text className="text-ink text-xl font-semibold">{t('attempt.closedTitle')}</Text>
          <Text className="text-center text-sm text-amber-800">
            {t(`errors.${attemptClosedCode}`)}
          </Text>
          <Pressable
            className="rounded-control bg-accent items-center px-4 py-3"
            onPress={() =>
              router.replace({ pathname: '/attempts/[id]/review', params: { id: attemptId } })
            }
            testID="attempt-closed-view-result"
          >
            <Text className="text-sm font-medium text-white">{t('attempt.viewResult')}</Text>
          </Pressable>
        </View>
      </SafeAreaView>
    );
  }

  if (attemptQuery.isError || !attemptQuery.data) {
    const code =
      attemptQuery.error instanceof AttemptsApiError ? attemptQuery.error.code : 'INTERNAL_ERROR';
    if (code === 'UNAUTHENTICATED') {
      // The redirect effect above is already pushing to `/sign-in`.
      return (
        <View className="bg-page flex-1 items-center justify-center">
          <ActivityIndicator />
        </View>
      );
    }
    return (
      <ErrorState
        errorCode={code}
        onRetry={() => void attemptQuery.refetch()}
        testID="attempt-error"
      />
    );
  }

  if (currentQuestion === null) {
    return (
      <View className="bg-page flex-1 items-center justify-center">
        <Text className="text-muted text-sm">{t('attempt.emptyPaper')}</Text>
      </View>
    );
  }

  const draft = draftFor(currentQuestion);

  return (
    <SafeAreaView edges={['bottom']} className="bg-page flex-1">
      <Stack.Screen
        options={{
          headerShown: true,
          title: t('attempt.questionCounter', {
            current: currentIndex + 1,
            total: questions.length,
          }),
        }}
      />
      <View
        className="border-subtle flex-row items-center justify-between border-b px-4 py-2.5"
        testID="attempt-topbar"
      >
        <View
          className={
            countdownDanger
              ? 'rounded-control bg-red-50 px-3 py-1.5'
              : 'rounded-control bg-amber-50 px-3 py-1.5'
          }
          testID="countdown"
          accessibilityLabel={countdownDanger ? 'danger' : 'normal'}
        >
          <Text
            className={
              countdownDanger
                ? 'text-sm font-medium text-red-800'
                : 'text-sm font-medium text-amber-800'
            }
          >
            {remainingLabel ?? t('attempt.untimed')}
          </Text>
        </View>
        <View className="flex-row items-center gap-3">
          <Text className="text-muted text-xs" testID="save-state">
            {t(`attempt.saveState.${saveQueue.overallState}`)}
          </Text>
          {(saveQueue.overallState === 'failed' || saveQueue.overallState === 'retrying') &&
          !sessionExpired ? (
            <Pressable onPress={retrySaves} testID="retry-save">
              <Text className="text-accent text-xs font-medium underline">
                {t('attempt.retrySave')}
              </Text>
            </Pressable>
          ) : null}
        </View>
      </View>

      {timeUp ? (
        <Text
          className="mx-4 mt-3 rounded-card border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950"
          accessibilityRole="alert"
          testID="time-up"
        >
          {t('attempt.timeUp')}
        </Text>
      ) : null}

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ gap: 8, paddingHorizontal: 16, paddingVertical: 10 }}
        testID="question-map"
      >
        {questions.map((question, index) => {
          const answered = isAnswered(question);
          const active = index === currentIndex;
          return (
            <Pressable
              key={question.attemptQuestionId}
              onPress={() => goTo(index)}
              testID={`question-chip-${index}`}
              accessibilityState={{ selected: active }}
              accessibilityLabel={t(`attempt.legend.${answered ? 'answered' : 'unanswered'}`)}
              className={
                active
                  ? 'bg-accent h-9 w-9 items-center justify-center rounded-control'
                  : answered
                    ? 'h-9 w-9 items-center justify-center rounded-control border border-emerald-200 bg-emerald-50'
                    : 'border-border h-9 w-9 items-center justify-center rounded-control border'
              }
            >
              <Text
                className={
                  active ? 'text-sm font-medium text-white' : 'text-ink text-sm font-medium'
                }
              >
                {index + 1}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>

      <ScrollView contentContainerStyle={{ padding: 16, gap: 16 }}>
        <AnswerCard
          question={currentQuestion}
          draft={draft}
          onSelectOnly={(optionId) => selectOnlyOption(currentQuestion, optionId)}
          onToggle={(optionId) => toggleOption(currentQuestion, optionId)}
          onTextChange={(value) => onTextInput(currentQuestion, value)}
          onTextBlur={() => void flushText()}
          maxLength={TEXT_ANSWER_MAX_LENGTH}
        />

        {unsavedBlocked ? (
          <Text
            className="rounded-card border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950"
            testID="unsaved-blocked"
          >
            {t('attempt.unsavedBlocked')}
          </Text>
        ) : null}
        {submitErrorCode ? (
          <Text
            className="rounded-card border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900"
            testID="submit-error"
          >
            {t(`errors.${submitErrorCode}`)}
          </Text>
        ) : null}

        <Text className="text-muted text-sm" testID="answered-summary">
          {t('attempt.answeredSummary', { answered: answeredCount, total: questions.length })}
        </Text>

        <View className="flex-row items-center justify-between gap-3">
          <Pressable
            className="border-border rounded-control border px-4 py-2.5 disabled:opacity-50"
            disabled={currentIndex === 0}
            onPress={() => goTo(currentIndex - 1)}
            testID="attempt-previous"
          >
            <Text className="text-ink text-sm font-medium">{t('attempt.previous')}</Text>
          </Pressable>
          <Pressable
            className="bg-accent rounded-control px-4 py-2.5 disabled:opacity-50"
            disabled={currentIndex >= questions.length - 1}
            onPress={() => goTo(currentIndex + 1)}
            testID="attempt-next"
          >
            <Text className="text-sm font-medium text-white">{t('attempt.next')}</Text>
          </Pressable>
        </View>

        <Pressable
          className="border-border items-center rounded-control border px-4 py-3 disabled:opacity-50"
          disabled={submitMutation.isPending || sessionExpired}
          onPress={confirmSubmit}
          testID="attempt-submit"
        >
          <Text className="text-ink text-sm font-medium">
            {t(submitMutation.isPending ? 'attempt.submitting' : 'attempt.submit')}
          </Text>
        </Pressable>
      </ScrollView>
    </SafeAreaView>
  );
}
