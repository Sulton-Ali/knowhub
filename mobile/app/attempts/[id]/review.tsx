import type { AttemptReviewItem } from '@knowhub/contracts';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, ScrollView, Text, View } from 'react-native';

import { AttemptsApiError, useAttemptReview } from '../../../src/api/attempts';
import { ErrorState } from '../../../src/components/ErrorState';
import { firstParam } from '../../../src/content/route-params';

/** How a single reviewed question reads to the student who wrote it. */
type ReviewOutcome = 'correct' | 'incorrect' | 'unanswered';

/**
 * The two statuses the review endpoint can return on its success path (`docs/05-API.md`
 * § Assessment — taking a test, review precedence table). `in_progress` and `abandoned`
 * are `409 ATTEMPT_NOT_GRADED` and never reach this screen.
 */
const STATUS_LABEL_KEY: Readonly<Record<string, string>> = {
  submitted: 'attemptReview.status.submitted',
  expired: 'attemptReview.status.expired',
};

function outcomeOf(item: AttemptReviewItem): ReviewOutcome {
  if (item.yourAnswer.length === 0) {
    return 'unanswered';
  }
  return item.isCorrect ? 'correct' : 'incorrect';
}

/**
 * `/attempts/:id/review` — the per-question review of a graded attempt, and the ONLY
 * screen in this task that renders `correctAnswer`/`explanation` — both are optional on
 * every entry, withheld or not per `docs/05-API.md` § The reveal gate
 * (`tests.reveal_answers`), a server decision this screen renders as-is and never
 * re-implements or infers.
 *
 * Reached three ways: the paper screen's own Submit button (`router.replace` on a `200`),
 * the paper screen's deadline-passed state (`attempt.viewResult` — a student who ran out
 * of time is swept to `expired` and can never `submit` again, `410` permanently, so this
 * is their only path to a result), or a direct deep link/resume of an already-graded
 * attempt. `isCorrect`, `pointsAwarded`, `scorePercent` and `passed` are the student's
 * own result and are always present, even when the answer key is withheld.
 */
export default function AttemptReviewScreen() {
  const params = useLocalSearchParams<{ id: string | string[] }>();
  const attemptId = firstParam(params.id);
  const { t } = useTranslation();
  const reviewQuery = useAttemptReview(attemptId);
  const result = reviewQuery.data;

  const errorCode = reviewQuery.isError
    ? reviewQuery.error instanceof AttemptsApiError
      ? reviewQuery.error.code
      : 'INTERNAL_ERROR'
    : null;

  const items = result?.review ?? [];
  /**
   * True when the response carried no correct answer at ALL — the observable shape of a
   * withheld answer key. `every`, not `some`: a single revealed answer must suppress the
   * banner, matching `web/`'s `attempt-review.component.ts`.
   */
  const answersWithheld =
    items.length > 0 && items.every((item) => item.correctAnswer === undefined);

  return (
    <>
      <Stack.Screen options={{ headerShown: true, title: t('attemptReview.title') }} />
      {reviewQuery.isLoading ? (
        <View className="bg-page flex-1 items-center justify-center">
          <ActivityIndicator />
          <Text className="text-muted mt-2 text-sm">{t('attemptReview.loading')}</Text>
        </View>
      ) : errorCode !== null || !result ? (
        <ErrorState
          errorCode={errorCode ?? 'NOT_FOUND'}
          onRetry={() => void reviewQuery.refetch()}
          testID="review-error"
        />
      ) : (
        <ScrollView className="bg-page flex-1" contentContainerStyle={{ padding: 16, gap: 20 }}>
          <View
            className="border-border bg-surface gap-3 rounded-card border p-5"
            testID="review-summary"
          >
            {STATUS_LABEL_KEY[result.status] ? (
              <Text
                className="text-muted self-start rounded-full bg-subtle px-3 py-1 text-xs font-medium uppercase"
                testID="review-status"
              >
                {t(STATUS_LABEL_KEY[result.status]!)}
              </Text>
            ) : null}

            <Text className="text-ink font-mono text-3xl font-semibold" testID="review-score">
              {t('attemptReview.scoreValue', { score: result.scorePercent })}
            </Text>

            <View className="flex-row flex-wrap gap-x-8 gap-y-2">
              <View>
                <Text className="text-ink text-sm font-medium">
                  {t('attemptReview.pointsLabel')}
                </Text>
                <Text className="text-muted text-sm" testID="review-points">
                  {t('attemptReview.pointsValue', {
                    awarded: result.pointsAwarded,
                    possible: result.pointsPossible,
                  })}
                </Text>
              </View>
              <View>
                <Text className="text-ink text-sm font-medium">
                  {t('attemptReview.scoreLabel')}
                </Text>
                <Text
                  className={
                    result.passed
                      ? 'text-sm font-semibold text-emerald-700'
                      : 'text-ink text-sm font-semibold'
                  }
                  testID="review-passed"
                >
                  {t(result.passed ? 'attemptReview.passed' : 'attemptReview.failed')}
                </Text>
              </View>
            </View>

            {result.status === 'expired' ? (
              <Text
                className="text-muted rounded-card bg-subtle px-4 py-3 text-sm"
                testID="review-expired-note"
              >
                {t('attemptReview.expiredNote')}
              </Text>
            ) : null}
          </View>

          {answersWithheld ? (
            <Text
              className="text-muted rounded-card border border-border bg-subtle px-4 py-3 text-sm"
              testID="answers-withheld"
            >
              {t('attemptReview.answersHidden')}
            </Text>
          ) : null}

          {items.length === 0 ? (
            <Text className="text-muted text-sm" testID="review-empty">
              {t('attemptReview.empty')}
            </Text>
          ) : (
            <View className="gap-4">
              <Text className="text-ink text-lg font-semibold">
                {t('attemptReview.questionsTitle')}
              </Text>
              {items.map((item, index) => {
                const outcome = outcomeOf(item);
                return (
                  <View
                    key={item.attemptQuestionId}
                    className="border-border bg-surface gap-3 rounded-card border p-5"
                    testID="review-item"
                    accessibilityLabel={`review-outcome-${outcome}`}
                  >
                    <View className="flex-row items-baseline justify-between gap-2">
                      <Text className="text-faint text-xs font-medium uppercase">
                        {t('attemptReview.questionNumber', { number: index + 1 })}
                      </Text>
                      <Text
                        className={
                          outcome === 'correct'
                            ? 'text-sm font-semibold text-emerald-700'
                            : outcome === 'incorrect'
                              ? 'text-sm font-semibold text-red-700'
                              : 'text-faint text-sm font-semibold'
                        }
                        testID="review-outcome"
                      >
                        {t(`attemptReview.outcome.${outcome}`)}
                      </Text>
                    </View>

                    <Text className="text-ink font-medium">{item.prompt}</Text>
                    <Text className="text-faint text-xs">
                      {t('attemptReview.questionPoints', { points: item.pointsAwarded })}
                    </Text>

                    <View className="gap-1">
                      <Text className="text-ink text-sm font-medium">
                        {t('attemptReview.yourAnswer')}
                      </Text>
                      {item.yourAnswer.length === 0 ? (
                        <Text className="text-faint text-sm italic" testID="your-answer">
                          {t('attemptReview.notAnswered')}
                        </Text>
                      ) : (
                        <View testID="your-answer">
                          {item.yourAnswer.map((answer, answerIndex) => (
                            <Text key={answerIndex} className="text-muted text-sm">
                              • {answer}
                            </Text>
                          ))}
                        </View>
                      )}
                    </View>

                    {item.correctAnswer ? (
                      <View className="gap-1">
                        <Text className="text-ink text-sm font-medium">
                          {t('attemptReview.correctAnswer')}
                        </Text>
                        <View testID="correct-answer">
                          {item.correctAnswer.map((answer, answerIndex) => (
                            <Text key={answerIndex} className="text-sm text-emerald-800">
                              • {answer}
                            </Text>
                          ))}
                        </View>
                      </View>
                    ) : null}

                    {item.explanation ? (
                      <View className="gap-1">
                        <Text className="text-ink text-sm font-medium">
                          {t('attemptReview.explanation')}
                        </Text>
                        <Text className="text-muted text-sm" testID="explanation">
                          {item.explanation}
                        </Text>
                      </View>
                    ) : null}
                  </View>
                );
              })}
            </View>
          )}
        </ScrollView>
      )}
    </>
  );
}
