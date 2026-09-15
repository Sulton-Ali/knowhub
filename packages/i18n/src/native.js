// Metro-safe main-entry alternative, selected via the `react-native` export condition
// (package.json `exports["."]`). Metro/Hermes cannot parse import-attributes syntax,
// which `src/index.ts` requires under `module: NodeNext` so the built entry stays
// loadable by plain Node (see src/index.ts). This file is never compiled by tsc — it is
// copied to dist verbatim by the package build script — and is never executed by Node,
// only bundled by Metro, so a plain JSON import is safe here.
//
// Native platforms (ios/android/tvos/macos) only, by design for Phase 8: Expo's Metro
// config adds the `react-native` condition for those platforms only (see
// @expo/metro-config's `unstable_conditionsByPlatform`). Metro's `web`/server platforms
// resolve with the `browser`/`node` conditions instead, which are not listed on this
// package's `exports["."]`, so they fall through to `import`/`default` = the Node-safe
// `dist/src/index.js` with its import attributes — Metro cannot parse that either. If a
// later phase needs `expo export --platform web` or expo-router API routes to consume
// this package, that needs its own `browser`/`node` (or a shared bundler-safe) export
// condition; out of scope here.
//
// Keep this file's exported names in sync with src/index.ts: I18N_LOCALES,
// translations, errorMessageKey.
import en from '../en.json';
import ru from '../ru.json';
import uz from '../uz.json';

export const I18N_LOCALES = ['uz', 'ru', 'en'];

/** Nested translation trees keyed by locale code (Transloco / i18next). */
export const translations = {
  uz,
  ru,
  en,
};

/** i18n key for a machine-readable API error code (`errors.<code>`). */
export function errorMessageKey(code) {
  return `errors.${code}`;
}
