import type { CategoryTreeNode } from '@knowhub/contracts';
import { useTranslation } from 'react-i18next';
import { Pressable, ScrollView, Text } from 'react-native';

/**
 * Horizontal chip row for the category filter/facet, shared by the Library tab
 * (`?categoryId=` filter) and the Search tab (`?categoryId=` facet) — both read
 * `GET /categories` through `useCategories()` and flatten the tree the same way
 * (`flattenActiveCategories`), then pass the flat list in here.
 */
export function CategoryFilterChips({
  categories,
  value,
  onChange,
}: {
  categories: CategoryTreeNode[];
  value: string | undefined;
  onChange: (next: string | undefined) => void;
}) {
  const { t } = useTranslation();

  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={{ gap: 8, paddingHorizontal: 16, paddingVertical: 8 }}
    >
      <Chip
        testID="category-chip-any"
        label={t('search.facetAny')}
        active={value === undefined}
        onPress={() => onChange(undefined)}
      />
      {categories.map((cat) => (
        <Chip
          key={cat.id}
          testID={`category-chip-${cat.id}`}
          label={cat.name}
          active={value === cat.id}
          onPress={() => onChange(cat.id)}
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
