import { expoClient } from '@better-auth/expo/client';
import { createAuthClient } from 'better-auth/react';
import * as SecureStore from 'expo-secure-store';

import { API_URL } from '../config';
import { writeAuthToken } from './token-storage';

/**
 * better-auth's React client, wired for Expo (docs/02-TECH-STACK.md § Mobile,
 * docs/05-API.md § Authentication):
 *
 * - `expoClient` gives the `/auth/*` calls this client itself makes (sign-in, sign-up,
 *   sign-out, get-session) their own cookie-jar transport, persisted in
 *   `expo-secure-store` under `storagePrefix` keys. That transport is internal to this
 *   client and is NOT what `../api/http.ts` sends on `/v1/*` calls.
 * - `fetchOptions.onSuccess` separately captures the `set-auth-token` response header
 *   better-auth's `bearer` plugin echoes on sign-up, sign-in and every extension-on-use,
 *   storing it verbatim under its own secure-store key (`./token-storage.ts`) — that
 *   captured value is the actual `Authorization: Bearer <token>` `../api/http.ts` sends.
 */
export const authClient = createAuthClient({
  baseURL: API_URL,
  basePath: '/auth',
  plugins: [
    // `expoClient(...)`'s return type is generically parameterized against a
    // peer-qualified `@better-auth/core` instance that `createAuthClient`'s own
    // `BetterAuthClientPlugin` parameter type structurally rejects, even though both
    // resolve to the same 1.6.25 release satisfying `@better-auth/expo`'s declared peer
    // range (`^1.6.25`) — a type-only mismatch between the two packages' plugin
    // generics, not a runtime one (the plugin object's actual shape is exactly what the
    // client expects). A single-item `any` cast, rather than casting the whole `plugins`
    // array or client config, keeps `createAuthClient`'s generic inference of the base
    // client (`signIn`, `signUp`, `signOut`, `useSession`) intact.
    expoClient({
      scheme: 'knowhub',
      storagePrefix: 'knowhub',
      storage: SecureStore,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    }) as any,
  ],
  fetchOptions: {
    onSuccess: async (context) => {
      const token = context.response.headers.get('set-auth-token');
      if (token) {
        await writeAuthToken(token);
      }
    },
  },
});

export type AuthClient = typeof authClient;
