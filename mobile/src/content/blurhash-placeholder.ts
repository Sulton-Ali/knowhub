/**
 * `expo-image`'s `placeholder` prop treats a bare string as a URI, not a blurhash — its
 * own sniffing (`isBlurhashString` in `expo-image/src/utils/resolveSources.tsx`) only
 * recognises a string that already starts with the literal `blurhash:/` prefix; anything
 * else falls through to `{ uri: source }`. The object form (`{ blurhash, width, height }`)
 * is the one that actually resolves through `resolveBlurhashString` (phase-8/m4 review,
 * MAJOR 3, confirmed by reading `expo-image`'s source). 16×16 matches the size `web/`'s
 * own blurhash canvas decodes at (`content-cover-picture.component.ts`).
 */
export function blurhashPlaceholder(
  hash: string | null | undefined,
): { blurhash: string; width: number; height: number } | undefined {
  return hash ? { blurhash: hash, width: 16, height: 16 } : undefined;
}
