/**
 * `GET /search`'s `highlight` field is a fragment with `<em>` marking the matched text
 * (docs/05-API.md § Search: `"…<em>kitob</em>…"`) — server-rendered HTML meant for a web
 * `[innerHTML]` bind, not something `Text` can render directly. Rather than pull in an
 * HTML parser or `WebView` for two characters of markup, this splits the fragment into
 * plain-text segments with a `bold` flag, cheap enough to run per row (phase-8/m7 review,
 * MINOR 5). Any other markup in `highlight` (there never is any today — only `<em>`) is
 * left as literal text, not stripped or interpreted, so nothing is silently dropped.
 */
export interface HighlightSegment {
  text: string;
  bold: boolean;
}

const EM_TAG = /<em>(.*?)<\/em>/g;

export function parseHighlightSegments(highlight: string): HighlightSegment[] {
  const segments: HighlightSegment[] = [];
  let lastIndex = 0;

  for (const match of highlight.matchAll(EM_TAG)) {
    const index = match.index ?? 0;
    if (index > lastIndex) {
      segments.push({ text: highlight.slice(lastIndex, index), bold: false });
    }
    segments.push({ text: match[1] ?? '', bold: true });
    lastIndex = index + match[0].length;
  }
  if (lastIndex < highlight.length) {
    segments.push({ text: highlight.slice(lastIndex), bold: false });
  }
  return segments;
}
