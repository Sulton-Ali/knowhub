import { authClient } from './client';
import { throwIfAuthClientError } from './auth-client-result';
import { clearAuthToken } from './token-storage';

export type AuthSessionUser = {
  id: string;
  email: string;
  name: string;
  emailVerified: boolean;
};

export type AuthSessionState = {
  user: AuthSessionUser | null;
  isPending: boolean;
};

/**
 * Thin wrapper over the client's `useSession` (nanostores-backed, updates reactively on
 * sign-in/out) — screens read `user`/`isPending` instead of importing `authClient`
 * directly, mirroring `web/src/app/auth/auth-session.service.ts`'s boundary.
 */
export function useAuthSession(): AuthSessionState {
  const { data, isPending } = authClient.useSession();
  const user = data?.user;
  if (!user?.id || !user.email) {
    return { user: null, isPending };
  }
  return {
    user: {
      id: user.id,
      email: user.email,
      name: user.name ?? user.email,
      emailVerified: Boolean(user.emailVerified),
    },
    isPending,
  };
}

export async function signInEmail(input: { email: string; password: string }): Promise<void> {
  const result = await authClient.signIn.email({ email: input.email, password: input.password });
  throwIfAuthClientError(result);
}

export async function signUpEmail(input: {
  email: string;
  password: string;
  firstName: string;
  lastName: string;
  dateOfBirth?: string;
  callbackURL: string;
}): Promise<void> {
  const name = `${input.firstName} ${input.lastName}`.trim();
  const result = await authClient.signUp.email({
    email: input.email,
    password: input.password,
    name,
    firstName: input.firstName,
    lastName: input.lastName,
    ...(input.dateOfBirth ? { dateOfBirth: input.dateOfBirth } : {}),
    callbackURL: input.callbackURL,
  } as never);
  throwIfAuthClientError(result);
}

/**
 * The ONE place that forgets a session locally: clears the stored bearer token
 * (`./token-storage.ts`) and resets the client's own reactive session cache (the
 * nanostore `session` atom `useAuthSession` reads) to signed-out, without a network
 * round trip — mirrors the reset `@better-auth/expo`'s `expoClient` used to do
 * internally (`clearSessionCache`) now that this app doesn't use that plugin. Both a
 * user-initiated sign-out (below) and `../api/http.ts`'s 401 handling call this, so
 * there is exactly one "drop the session" code path, never two that can drift.
 */
export async function dropSession(): Promise<void> {
  await clearAuthToken();
  const sessionAtom = authClient.$store.atoms['session'];
  sessionAtom?.set({
    ...sessionAtom.get(),
    data: null,
    error: null,
    isPending: false,
    isRefetching: false,
  });
}

/**
 * Revokes the session server-side. The credential is dropped in `finally`, so a
 * network failure or a non-2xx response still leaves the device signed out locally —
 * the caller (`app/(tabs)/profile.tsx`) still sees the thrown error to show a mapped
 * `authErrors.*` message, but the stored token and cached session are gone either way.
 */
export async function signOut(): Promise<void> {
  try {
    const result = await authClient.signOut();
    throwIfAuthClientError(result);
  } finally {
    await dropSession();
  }
}
