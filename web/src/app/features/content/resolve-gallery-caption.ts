import type { GalleryCaption } from '@knowhub/contracts';
import type { I18nLocale } from '@knowhub/i18n';

/**
 * Picks one caption string out of the stored per-locale map — requested locale, then
 * `uz` → `ru` → `en`, then `undefined` if none is set (docs/05-API.md § Gallery: "picking
 * a display locale and falling back … is left to the client").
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
