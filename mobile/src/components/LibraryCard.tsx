import type { LibraryItemType } from '@knowhub/contracts';
import { Link } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Pressable, Text, View } from 'react-native';

/**
 * Compact library-link card — used by both the Library tab's list and the Search tab's
 * library-hit results (docs/05-API.md § Library, § Search). `sourceName`/`authorName`/
 * `categoryName` are optional and simply omitted when absent, rather than a second
 * near-duplicate card: a `GET /search` library hit (`SearchLibraryResult`) carries only
 * `id`/`itemType`/`title`/`url`, none of the `GET /library` list row's extra fields.
 */
export function LibraryCard({
  id,
  itemType,
  title,
  sourceName,
  authorName,
  categoryName,
  testID,
}: {
  id: string;
  itemType: LibraryItemType;
  title: string;
  sourceName?: string | null;
  authorName?: string | null;
  categoryName?: string | null;
  testID?: string;
}) {
  const { t } = useTranslation();
  const meta = [sourceName, authorName, categoryName].filter((value): value is string =>
    Boolean(value),
  );

  return (
    <Link href={{ pathname: '/library/[id]', params: { id } }} asChild>
      <Pressable
        testID={testID ?? 'library-card'}
        className="border-border mb-4 overflow-hidden rounded-card border bg-surface p-4"
      >
        <View className="gap-1.5">
          <Text className="text-faint text-[11px] font-semibold uppercase tracking-wide">
            {t(`library.itemType.${itemType}`)}
          </Text>
          <Text className="text-ink text-[15px] font-semibold leading-snug" numberOfLines={2}>
            {title}
          </Text>
          {meta.length > 0 ? (
            <Text className="text-muted text-[13px]" numberOfLines={1}>
              {meta.join(' · ')}
            </Text>
          ) : null}
        </View>
      </Pressable>
    </Link>
  );
}
