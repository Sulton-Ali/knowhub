import { API_URL } from '../config';
import { clearAuthToken, readAuthToken } from '../auth/token-storage';

/**
 * Fetch wrapper for `/v1/*` calls: attaches `Authorization: Bearer <token>` from
 * `expo-secure-store` (docs/05-API.md § Authentication) and clears the stored token on
 * a `401` so a stale or revoked session does not keep retrying with a dead token. Never
 * logs the token itself (AGENTS.md hard rule #10).
 */
export async function apiFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const token = await readAuthToken();
  const headers = new Headers(init.headers);
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const response = await fetch(`${API_URL}${path}`, { ...init, headers });

  if (response.status === 401) {
    await clearAuthToken();
  }

  return response;
}
