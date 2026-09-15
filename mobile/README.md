# @knowhub/mobile

The KnowHub student mobile app — Expo 57 (managed workflow), Expo Router, NativeWind,
TanStack Query, i18next. See `docs/02-TECH-STACK.md` § Mobile and
`docs/06-ROADMAP.md` Phase 8 for the product scope. This is the **Phase 8 M1 scaffold**:
routing, styling, i18n and app shell only — no auth client yet (Phase 8 M2), no real
screens beyond placeholders.

Built for **Expo Go and local dev builds** — no EAS, Apple or Google developer accounts
yet (owner ruling 2026-09-15). `docs/07-DEVOPS.md` § Mobile's EAS Build profiles are a
later Phase 8 task.

## Run it

From the repo root (installs the whole workspace, including this package):

```bash
pnpm install
```

Start the dev server:

```bash
pnpm --filter mobile start
```

This prints a QR code and a Metro URL. Three ways to open the app:

- **Expo Go on a physical phone** — install Expo Go from the App Store / Play Store, make
  sure the phone is on the **same Wi-Fi network** as the dev machine, and scan the QR
  code. A physical device cannot resolve the dev machine's `localhost` — see
  § API URL below.
- **Android emulator** — `pnpm --filter mobile android` (needs Android Studio's emulator
  running, or one it can launch). The emulator's `localhost` alias (`10.0.2.2`) is mapped
  to the host automatically by Expo's dev tooling, so the default API URL works
  unchanged.
- **iOS simulator** (macOS only) — `pnpm --filter mobile ios`.

## API URL

The backend base URL is typed via `app.config.ts`'s `extra.apiUrl` (read in
`src/config.ts`). Default: `http://localhost:3000` — correct for a simulator/emulator,
where `localhost` reaches the dev machine.

A **physical device** is not on the dev machine's network namespace and cannot resolve
`localhost` at all. Find the dev machine's LAN IP (`ipconfig getifaddr en0` on macOS,
`ip addr` on Linux) and set it before starting Metro:

```bash
EXPO_PUBLIC_API_URL=http://192.168.1.23:3000 pnpm --filter mobile start
```

The backend must also be listening on that interface, not just `localhost` — see
`docs/07-DEVOPS.md` § Local development for `pnpm --filter backend dev`.

## Locale behaviour

`src/i18n.ts` reads the device's locale list (`expo-localization`) at startup and picks
the first one KnowHub supports (`uz`, `ru`, `en`), falling back to `uz` if none match.
Translation content comes from `@knowhub/i18n`'s JSON files (`packages/i18n/{uz,ru,en}.json`
— the same files Transloco consumes on `web/`), imported by their package subpath
export directly (`@knowhub/i18n/uz.json`, not the package's main entry point — see the
comment in `src/i18n.ts` for why: Metro/Hermes cannot parse the main entry's dynamic
`import(..., { with: { type: 'json' } })`). There is no in-app language switcher yet
(Phase 8 scope beyond M1); changing the OS language and relaunching the app changes it.

## Design tokens

`tailwind.config.js` mirrors the colour, radius and font vocabulary in
`web/src/styles.css`'s `@theme` block (same values, different mechanism — NativeWind 4.2.6
runs on the Tailwind v3 engine, not `web/`'s Tailwind v4 CSS-native config; see the
comment at the top of `tailwind.config.js`). Font: `web/` bundles Geist via a web-only npm
package with no native equivalent — `fontFamily` is left at Tailwind's default (the
platform system font) until a later task adds the font files via `expo-font`.

## Two dependency-graph issues fixed getting NativeWind + Expo Router to bundle

`metro.config.js` is stock Expo (`getDefaultConfig` + `withNativeWind`, nothing else) —
it does not need to be anything more, once the actual causes below are fixed at the
`package.json` level:

- `nativewind`'s `jsx-runtime` re-exports `react-native-css-interop/jsx-runtime`
  (`babel-preset-expo`'s `jsxImportSource: 'nativewind'` option imports it), but
  `react-native-css-interop` was only ever a **transitive** dependency (of `nativewind`),
  not declared directly — so it wasn't guaranteed to land inside `mobile/node_modules`
  where Metro's resolver looks first from `mobile/app/**` files. Declaring
  `react-native-css-interop` 0.2.6 as a **direct** dependency of `mobile/` (exact,
  matching `nativewind`'s own pinned version) fixes this outright; no custom Metro
  resolver logic is needed. (An earlier version of this file worked around the symptom
  with a `resolver.resolveRequest` fallback — the real fix is the missing direct
  dependency, not a Metro limitation.)
- A stray `@babel/generator@8.x` elsewhere in the monorepo's dependency graph was reachable
  by `react-native-worklets`' Babel plugin (an undeclared/phantom dependency of that
  package), crashing the worklet transform with a Babel-8-vs-7 API mismatch. Pinned
  `@babel/core` and `@babel/generator` explicitly in `devDependencies` to force a
  consistent 7.x resolution.

## Quality

```bash
pnpm --filter mobile lint        # eslint (root flat config)
pnpm --filter mobile typecheck   # tsc --noEmit
pnpm --filter mobile test        # jest (jest-expo preset)
```

All three run as part of the root `pnpm lint` / `pnpm typecheck` / `pnpm test` (and
therefore `pnpm verify`), same as every other workspace package.

Test runner is **Jest via `jest-expo`**, not Vitest (the rest of the monorepo's default):
Vitest has no reliable out-of-the-box transform for React Native's Flow-typed source and
native module mocks, whereas `jest-expo` is Expo's own SDK-matched preset built exactly
for this. Route files under `app/` are Expo Router routes — test files live in `src/`
(`src/screens/HomeScreen.test.tsx`), not colocated in `app/`, because Expo Router's file
scanner picks up every file under `app/` as a potential route/bundle input, which pulled a
Node-only test dependency into the app bundle when a test briefly lived there.

## Verify Metro resolves the monorepo

```bash
pnpm --filter mobile exec expo export --platform android
pnpm --filter mobile exec expo export --platform ios
```

Both must produce a `dist/` bundle without a resolver error. `expo export` (all
platforms, including web) is **not** expected to succeed — `web/` is a separate Angular
app; this package has no `react-native-web` dependency and does not target a web build.
