import type { GalleryCaption } from '@knowhub/contracts';
import type { I18nLocale } from '@knowhub/i18n';

/**
 * Mirrors `web/src/app/features/content/resolve-gallery-caption.ts` — picks one caption
 * string out of the stored per-locale map: requested locale, then `uz` → `ru` → `en`, then
 * `undefined` if none is set (docs/05-API.md § Gallery: "picking a display locale and
 * falling back … is left to the client"). `I18nLocale` is imported type-only — importing
 * `@knowhub/i18n`'s runtime export would pull in its JSON-import-attribute entry point,
 * which Metro cannot parse (see `mobile/src/i18n.ts`'s comment).
 */
export function resolveGalleryCaption(
  caption: GalleryCaption,
  locale: I18nLocale,
): string | undefined {
  const order: I18nLocale[] = [locale, 'uz', 'ru', 'en'];
  for (const key of order) {
    const value = caption[key];
    if (value !== undefined && value.length > 0) {
      return value;
    }
  }
  return undefined;
}
