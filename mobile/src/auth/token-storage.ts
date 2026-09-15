import * as SecureStore from 'expo-secure-store';

/**
 * The bearer session token, captured from better-auth's `set-auth-token` response
 * header and sent back as `Authorization: Bearer <token>` — both on the `/auth/*` calls
 * `./client.ts`'s client makes itself (via better-fetch's `auth: { type: 'Bearer' }`
 * option) and on every `/v1/*` call (`../api/http.ts`). This is the ONE credential
 * store for the app (owner ruling 2026-09-15: no separate `@better-auth/expo`
 * cookie-jar store — see `./client.ts`'s doc comment for why) — `expo-secure-store`,
 * never `AsyncStorage`.
 */
const AUTH_TOKEN_KEY = 'knowhub_auth_token';

/**
 * iOS only (`SecureStoreOptions.keychainAccessible` is a no-op on Android): the token
 * is readable only while the device is unlocked, and does NOT migrate to a new device
 * via an encrypted backup/restore — stricter than the SDK default (`WHEN_UNLOCKED`,
 * which does migrate).
 */
const KEYCHAIN_OPTIONS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};

export async function readAuthToken(): Promise<string | null> {
  return SecureStore.getItemAsync(AUTH_TOKEN_KEY, KEYCHAIN_OPTIONS);
}

export async function writeAuthToken(token: string): Promise<void> {
  await SecureStore.setItemAsync(AUTH_TOKEN_KEY, token, KEYCHAIN_OPTIONS);
}

export async function clearAuthToken(): Promise<void> {
  await SecureStore.deleteItemAsync(AUTH_TOKEN_KEY, KEYCHAIN_OPTIONS);
}
