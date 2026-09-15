import type { AttemptQuestion } from '@knowhub/contracts';
import { useTranslation } from 'react-i18next';
import { Pressable, Text, TextInput, View } from 'react-native';

import type { AnswerDraft } from './answer-save-queue';

/**
 * One question's interactive answer UI — single/multi choice, `true_false` (rendered
 * identically to single choice, using the frozen option text the server already
 * localised — no hardcoded "True"/"False" label, matching
 * `web/`'s `take-attempt.component.ts`, which has no such label either) and
 * `short_answer`. Pure presentation: `app/attempts/[id].tsx` owns the draft state and
 * the save queue: {@link AnswerCard} only reports taps/keystrokes upward.
 */
export type AnswerCardProps = {
  question: AttemptQuestion;
  draft: AnswerDraft;
  /** `single_choice`/`true_false`: replaces the whole selection with one id. */
  onSelectOnly: (optionId: string) => void;
  /** `multi_choice`: adds/removes one id from the selection. */
  onToggle: (optionId: string) => void;
  onTextChange: (value: string) => void;
  onTextBlur: () => void;
  maxLength: number;
};

export function AnswerCard({
  question,
  draft,
  onSelectOnly,
  onToggle,
  onTextChange,
  onTextBlur,
  maxLength,
}: AnswerCardProps) {
  const { t } = useTranslation();
  const charactersLeft = maxLength - (draft.textAnswer ?? '').length;

  return (
    <View
      className="border-border bg-surface gap-5 rounded-card border p-6"
      testID="answer-card"
      accessibilityLabel={`question-${question.attemptQuestionId}`}
    >
      <View className="flex-row items-start justify-between gap-4">
        <Text className="text-ink flex-1 text-lg font-semibold" testID="question-prompt">
          {question.prompt}
        </Text>
        <Text className="text-faint shrink-0 text-xs">
          {t('attempt.questionPoints', { points: question.pointsPossible })}
        </Text>
      </View>

      {question.type === 'multi_choice' ? (
        <View className="gap-2.5" testID="answer-multi-choice">
          <Text className="text-muted text-sm">{t('attempt.chooseMany')}</Text>
          {(question.options ?? []).map((option) => (
            <OptionRow
              key={option.id}
              label={option.text}
              selected={draft.selectedOptionIds.includes(option.id)}
              onPress={() => onToggle(option.id)}
              testID={`answer-option-${option.id}`}
            />
          ))}
        </View>
      ) : question.type === 'short_answer' ? (
        <View className="gap-1.5" testID="answer-short-answer">
          <Text className="text-muted text-sm">{t('attempt.textAnswerLabel')}</Text>
          <TextInput
            multiline
            maxLength={maxLength}
            value={draft.textAnswer ?? ''}
            onChangeText={onTextChange}
            onBlur={onTextBlur}
            className="border-border text-ink rounded-control border px-3 py-2 text-sm"
            testID="answer-text-input"
          />
          <Text className="text-faint text-xs">
            {t('attempt.charactersLeft', { count: charactersLeft })}
          </Text>
        </View>
      ) : (
        <View className="gap-2.5" testID="answer-single-choice">
          <Text className="text-muted text-sm">{t('attempt.chooseOne')}</Text>
          {(question.options ?? []).map((option) => (
            <OptionRow
              key={option.id}
              label={option.text}
              selected={draft.selectedOptionIds.includes(option.id)}
              onPress={() => onSelectOnly(option.id)}
              testID={`answer-option-${option.id}`}
            />
          ))}
        </View>
      )}
    </View>
  );
}

function OptionRow({
  label,
  selected,
  onPress,
  testID,
}: {
  label: string;
  selected: boolean;
  onPress: () => void;
  testID: string;
}) {
  return (
    <Pressable
      onPress={onPress}
      testID={testID}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      className={
        selected
          ? 'border-accent bg-accent-subtle rounded-control border px-4 py-3.5'
          : 'border-border rounded-control border px-4 py-3.5'
      }
    >
      <Text className={selected ? 'text-ink text-sm font-medium' : 'text-ink text-sm'}>
        {label}
      </Text>
    </Pressable>
  );
}
