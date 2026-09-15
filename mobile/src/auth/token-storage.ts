import * as SecureStore from 'expo-secure-store';

/**
 * The bearer session token, captured from better-auth's `set-auth-token` response
 * header and sent back as `Authorization: Bearer <token>` on every `/v1/*` call
 * (`../api/http.ts`) — docs/05-API.md § Authentication. Stored under its own key,
 * separate from `expoClient`'s own cookie-jar storage (`knowhub_cookie` /
 * `knowhub_session_data`, managed internally by `@better-auth/expo/client` for the
 * `/auth/*` client itself) — `expo-secure-store`, never `AsyncStorage`.
 */
const AUTH_TOKEN_KEY = 'knowhub_auth_token';

export async function readAuthToken(): Promise<string | null> {
  return SecureStore.getItemAsync(AUTH_TOKEN_KEY);
}

export async function writeAuthToken(token: string): Promise<void> {
  await SecureStore.setItemAsync(AUTH_TOKEN_KEY, token);
}

export async function clearAuthToken(): Promise<void> {
  await SecureStore.deleteItemAsync(AUTH_TOKEN_KEY);
}
