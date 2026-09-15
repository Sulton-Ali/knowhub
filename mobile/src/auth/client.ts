import { createAuthClient } from 'better-auth/react';

import { API_URL } from '../config';
import { readAuthToken, writeAuthToken } from './token-storage';

/**
 * better-auth's React client (docs/02-TECH-STACK.md § Mobile, docs/05-API.md §
 * Authentication).
 *
 * Owner ruling 2026-09-15: **not** `@better-auth/expo`'s `expoClient`. Two review
 * passes flagged the server-side `expo()` plugin it pairs with as a public open
 * redirect (`/auth/expo-authorization-proxy`) that also plants OAuth state — dropped
 * until real OAuth wiring needs it. Without that plugin, `expoClient` brings nothing
 * email+password needs: its whole job is a SECOND, separate cookie-jar credential
 * store (its own `storagePrefix` keys in secure storage) plus an OAuth browser-proxy
 * flow. Keeping it would mean two local credential stores to keep in sync (the
 * cookie jar AND `./token-storage.ts`'s bearer token) for no behavioural gain here.
 *
 * Instead: better-fetch's own `auth: { type: 'Bearer', token: () => … }` option
 * attaches `Authorization: Bearer <token>` from `./token-storage.ts` — the SAME store
 * `../api/http.ts` reads for `/v1/*` calls — to every request this client makes too
 * (sign-in has no token yet, so the header is simply absent on the first call;
 * get-session/sign-out pick up whatever `fetchOptions.onSuccess` last captured).
 * `credentials: 'omit'`: the app never relies on a cookie jar, so there is nothing to
 * send or accept as a cookie.
 */
/**
 * Exported separately from the built client so `client.test.ts` can build its OWN
 * instance with a mocked `fetchOptions.customFetchImpl` — the real config, not a
 * hand-copied stand-in that could drift from it.
 */
export const authClientOptions = {
  baseURL: API_URL,
  basePath: '/auth',
  fetchOptions: {
    credentials: 'omit' as const,
    auth: {
      type: 'Bearer' as const,
      token: async () => (await readAuthToken()) ?? undefined,
    },
    onSuccess: async (context: { response: Response }) => {
      const token = context.response.headers.get('set-auth-token');
      if (token) {
        await writeAuthToken(token);
      }
    },
  },
};

export const authClient = createAuthClient(authClientOptions);

export type AuthClient = typeof authClient;
