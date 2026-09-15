import type { ExpoConfig } from 'expo/config';

/**
 * API base URL, typed via `extra` (docs/02-TECH-STACK.md § Mobile).
 *
 * Default `http://localhost:3000` works from an iOS simulator or an Android emulator
 * that maps `localhost` to the host machine (Expo's Android emulator does this
 * automatically over `10.0.2.2` — Expo Go/dev-client rewrite `localhost` for you).
 * A **physical** device is not on the host's network namespace, so it cannot resolve
 * `localhost` to the dev machine at all: set `EXPO_PUBLIC_API_URL` to the dev machine's
 * LAN IP before starting Metro, e.g.
 *
 *   EXPO_PUBLIC_API_URL=http://192.168.1.23:3000 pnpm --filter mobile start
 *
 * `EXPO_PUBLIC_`-prefixed env vars are inlined by Expo's bundler at build time — see
 * `mobile/README.md`.
 */
const DEFAULT_API_URL = 'http://localhost:3000';
const apiUrl = process.env.EXPO_PUBLIC_API_URL ?? DEFAULT_API_URL;

/**
 * `web/`'s public SSR app base URL — the `baseUrl` the reading WebView resolves
 * relative links (`href="/foo"`) in `bodyHtml` against (ADR-005 rich text allows
 * site-relative paths). Same simulator/emulator-vs-physical-device caveat as
 * `apiUrl` above: default `http://localhost:4200` is `web/`'s default dev port. Also
 * used to build the sign-up `callbackURL` for email verification — there is no
 * mobile-hosted verify-email page, so that link opens `web/`'s.
 */
const DEFAULT_WEB_URL = 'http://localhost:4200';
const webUrl = process.env.EXPO_PUBLIC_WEB_URL ?? DEFAULT_WEB_URL;

export interface KnowHubAppConfigExtra {
  apiUrl: string;
  webUrl: string;
}

const config: ExpoConfig = {
  name: 'KnowHub',
  slug: 'knowhub',
  scheme: 'knowhub',
  version: '0.0.0',
  orientation: 'portrait',
  userInterfaceStyle: 'automatic',
  plugins: ['expo-router', 'expo-localization', 'expo-image', 'expo-secure-store'],
  extra: {
    apiUrl,
    webUrl,
  } satisfies KnowHubAppConfigExtra,
};

export default config;
