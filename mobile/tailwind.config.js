/**
 * KnowHub design tokens, mirrored from `web/src/styles.css` `@theme` block
 * (phase-7.5/D1 foundation — docs/06-ROADMAP.md Phase 7.5) so the mobile app shares the
 * web app's colour, radius and font vocabulary.
 *
 * NativeWind 4.2.6 runs on the Tailwind v3 engine (`react-native-css-interop@0.2.6`
 * declares a `tailwindcss: ~3` peer) — this is a JS config file, not the CSS-native
 * `@theme` block `web/` uses under Tailwind v4. Same token values, different mechanism.
 *
 * Font: `web/` loads Geist via `@fontsource/geist`, a web-only npm package that ships
 * CSS `@font-face` rules — there is no equivalent for React Native. Bundling Geist here
 * would mean shipping and loading actual font files via `expo-font`, which is unrequested
 * scope for this scaffold. `fontFamily` is therefore left at Tailwind's default (the
 * platform system font: San Francisco on iOS, Roboto on Android) until a later task adds
 * the font files explicitly.
 */
/* eslint-disable @typescript-eslint/no-require-imports -- loaded directly as CommonJS by the Tailwind/NativeWind CLI, before any transform runs. */
/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./app/**/*.{js,jsx,ts,tsx}', './src/**/*.{js,jsx,ts,tsx}'],
  presets: [require('nativewind/preset')],
  theme: {
    extend: {
      colors: {
        page: '#f8f9fb',
        surface: '#ffffff',
        border: '#e4e7ec',
        subtle: '#f1f3f6',
        ink: '#101828',
        muted: '#475467',
        faint: '#98a2b3',
        accent: '#4f46e5',
        'accent-hover': '#4338ca',
        'accent-subtle': '#eef2ff',
      },
      borderRadius: {
        control: '8px',
        card: '12px',
      },
    },
  },
  plugins: [],
};
