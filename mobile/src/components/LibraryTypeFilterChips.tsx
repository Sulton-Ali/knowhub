import type { LibraryItemType } from '@knowhub/contracts';
import { LIBRARY_ITEM_TYPES } from '@knowhub/contracts';
import { useTranslation } from 'react-i18next';
import { Pressable, ScrollView, Text } from 'react-native';

/**
 * Horizontal chip row for the library item-type filter (docs/05-API.md § Library) —
 * same shape as `TypeFilterChips`, but a distinct component because it filters a
 * different enum (`LibraryItemType`, not `ContentType`).
 */
export function LibraryTypeFilterChips({
  value,
  onChange,
}: {
  value: LibraryItemType | undefined;
  onChange: (next: LibraryItemType | undefined) => void;
}) {
  const { t } = useTranslation();

  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={{ gap: 8, paddingHorizontal: 16, paddingVertical: 8 }}
    >
      {/* Reuses `search.facetAny` — same "no filter" semantics `TypeFilterChips` already
          uses, no new i18n key needed. */}
      <Chip
        testID="library-type-chip-any"
        label={t('search.facetAny')}
        active={value === undefined}
        onPress={() => onChange(undefined)}
      />
      {LIBRARY_ITEM_TYPES.map((type) => (
        <Chip
          key={type}
          testID={`library-type-chip-${type}`}
          label={t(`library.itemType.${type}`)}
          active={value === type}
          onPress={() => onChange(type)}
        />
      ))}
    </ScrollView>
  );
}

function Chip({
  label,
  active,
  onPress,
  testID,
}: {
  label: string;
  active: boolean;
  onPress: () => void;
  testID?: string;
}) {
  return (
    <Pressable
      testID={testID}
      onPress={onPress}
      className={
        active
          ? 'rounded-control bg-accent px-3.5 py-2'
          : 'border-border rounded-control border bg-surface px-3.5 py-2'
      }
    >
      <Text
        className={active ? 'text-sm font-medium text-white' : 'text-muted text-sm font-medium'}
      >
        {label}
      </Text>
    </Pressable>
  );
}
