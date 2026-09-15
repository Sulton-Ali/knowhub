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

export interface KnowHubAppConfigExtra {
  apiUrl: string;
}

const config: ExpoConfig = {
  name: 'KnowHub',
  slug: 'knowhub',
  scheme: 'knowhub',
  version: '0.0.0',
  orientation: 'portrait',
  userInterfaceStyle: 'automatic',
  plugins: ['expo-router', 'expo-localization', 'expo-image'],
  extra: {
    apiUrl,
  } satisfies KnowHubAppConfigExtra,
};

export default config;
