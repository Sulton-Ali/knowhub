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
}): Promise<void> {
  const name = `${input.firstName} ${input.lastName}`.trim();
  const result = await authClient.signUp.email({
    email: input.email,
    password: input.password,
    name,
    firstName: input.firstName,
    lastName: input.lastName,
  } as never);
  throwIfAuthClientError(result);
}

/**
 * Revokes the session server-side (`authClient.signOut`) and clears the locally stored
 * bearer token — sign-out never returns a `set-auth-token` to overwrite it, so
 * `client.ts`'s capture hook cannot do this on its own.
 */
export async function signOut(): Promise<void> {
  const result = await authClient.signOut();
  throwIfAuthClientError(result);
  await clearAuthToken();
}
