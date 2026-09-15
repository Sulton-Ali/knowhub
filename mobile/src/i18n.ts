// Import the JSON translation files by their `@knowhub/i18n` subpath exports directly
// (`./uz.json`, `./ru.json`, `./en.json`), NOT the package's main entry point
// (`@knowhub/i18n`, i.e. `src/index.ts`). That entry point's `loadTranslations()` uses a
// dynamic `import('../uz.json', { with: { type: 'json' } })` — import *attributes*
// syntax Metro/Hermes cannot parse yet, which fails `expo export` with a hard
// `SyntaxError` the moment anything reaches that file, even an unused export (Metro
// parses a module in full before any tree-shaking). `I18nLocale` is a type-only import,
// erased by the TypeScript/Babel transform before Metro ever sees it, so it does not
// pull the same file in at runtime.
import en from '@knowhub/i18n/en.json';
import ru from '@knowhub/i18n/ru.json';
import uz from '@knowhub/i18n/uz.json';
import type { I18nLocale } from '@knowhub/i18n';
import { getLocales, type Locale } from 'expo-localization';
import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';

const SUPPORTED_LOCALES = ['uz', 'ru', 'en'] as const satisfies readonly I18nLocale[];

/**
 * Device locale (uz/ru/en), falling back to uz — docs/02-TECH-STACK.md § Mobile.
 * `locales` defaults to the real device list but is injectable so this stays pure and
 * testable without mocking `expo-localization` (see `resolveDeviceLocale.test.ts`).
 */
export function resolveDeviceLocale(
  locales: readonly Pick<Locale, 'languageCode'>[] = getLocales(),
): I18nLocale {
  for (const { languageCode } of locales) {
    const match = SUPPORTED_LOCALES.find((locale) => locale === languageCode);
    if (match) {
      return match;
    }
  }
  return 'uz';
}

void i18n.use(initReactI18next).init({
  resources: {
    uz: { translation: uz },
    ru: { translation: ru },
    en: { translation: en },
  },
  lng: resolveDeviceLocale(),
  fallbackLng: 'uz',
  interpolation: { escapeValue: false },
});

export default i18n;
