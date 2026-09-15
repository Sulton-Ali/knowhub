import { Text } from 'react-native';

import { parseHighlightSegments } from '../search/highlight-segments';

/**
 * Renders `text`, or — when `highlight` is present (a `GET /search` hit,
 * docs/05-API.md § Search) — the matched fragment with its `<em>` runs bold instead of
 * plain text, via `parseHighlightSegments` (phase-8/m7 review, MINOR 5). Nested `Text`
 * is the React Native way to mix styles within one run of text.
 */
export function HighlightedText({
  text,
  highlight,
  className,
  numberOfLines,
}: {
  text: string;
  highlight?: string;
  className?: string;
  numberOfLines?: number;
}) {
  if (!highlight) {
    return (
      <Text className={className} numberOfLines={numberOfLines}>
        {text}
      </Text>
    );
  }

  return (
    <Text className={className} numberOfLines={numberOfLines}>
      {parseHighlightSegments(highlight).map((segment, index) => (
        <Text key={index} className={segment.bold ? 'font-bold' : undefined}>
          {segment.text}
        </Text>
      ))}
    </Text>
  );
}
