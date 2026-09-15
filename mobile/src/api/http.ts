import { API_URL } from '../config';
import { dropSession } from '../auth/session';
import { readAuthToken } from '../auth/token-storage';

/**
 * Fetch wrapper for `/v1/*` calls: attaches `Authorization: Bearer <token>` from
 * `expo-secure-store` (docs/05-API.md § Authentication) and, on a `401`, drops the
 * session through the SAME `dropSession` a user-initiated sign-out uses
 * (`../auth/session.ts`) — one code path for "forget this session", not a second
 * copy of the clearing logic here. Never logs the token itself (AGENTS.md hard rule
 * #10).
 */
export async function apiFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const token = await readAuthToken();
  const headers = new Headers(init.headers);
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const response = await fetch(`${API_URL}${path}`, { ...init, headers });

  if (response.status === 401) {
    await dropSession();
  }

  return response;
}
