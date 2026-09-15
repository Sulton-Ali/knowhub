import type { ContentType } from '@knowhub/contracts';
import { CONTENT_TYPES } from '@knowhub/contracts';
import { useTranslation } from 'react-i18next';
import { Pressable, ScrollView, Text } from 'react-native';

const TYPE_LABEL_KEY: Record<ContentType, string> = {
  post: 'content.typePost',
  video: 'content.typeVideo',
  photo_gallery: 'content.typeGallery',
};

/** Horizontal chip row: "All" plus one chip per `ContentType`, mirroring the type filter
 * the web feed supports via `?type=` (docs/05-API.md § Content — public reads). */
export function TypeFilterChips({
  value,
  onChange,
}: {
  value: ContentType | undefined;
  onChange: (next: ContentType | undefined) => void;
}) {
  const { t } = useTranslation();

  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={{ gap: 8, paddingHorizontal: 16, paddingVertical: 8 }}
    >
      {/* Reuses `search.facetAny` ("Any") — same "no type filter" semantics the search
          screen's own type facet already uses, no new i18n key needed. */}
      <Chip
        label={t('search.facetAny')}
        active={value === undefined}
        onPress={() => onChange(undefined)}
      />
      {CONTENT_TYPES.map((type) => (
        <Chip
          key={type}
          label={t(TYPE_LABEL_KEY[type])}
          active={value === type}
          onPress={() => onChange(type)}
        />
      ))}
    </ScrollView>
  );
}

function Chip({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  return (
    <Pressable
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
