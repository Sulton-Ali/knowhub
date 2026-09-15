import {
  apiErrorEnvelopeSchema,
  leaderboardQuerySchema,
  leaderboardResponseSchema,
  meBadgesResponseSchema,
  meCertificatesResponseSchema,
  meRolesResponseSchema,
  meStatsResponseSchema,
  verifyCertificateResponseSchema,
  type LeaderboardPeriod,
  type LeaderboardResponse,
  type LeaderboardScope,
  type MeBadgesResponse,
  type MeCertificatesResponse,
  type MeStatsResponse,
  type UserRole,
  type VerifyCertificateResponse,
} from '@knowhub/contracts';
import type { I18nLocale } from '@knowhub/i18n';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import type { ZodType } from 'zod';

import { apiFetch } from './http';
import { fetchPublicJson, KnowHubApiError } from './public';
import { useAuthSession } from '../auth/session';
import { SUPPORTED_LOCALES } from '../i18n-locales';

/**
 * Authenticated GET fetch helper for `mobile/` — the bearer-attaching counterpart to
 * `./public.ts`'s `fetchPublicJson` (docs/05-API.md § Scoring and gamification,
 * § Certificates). Reuses `apiFetch` (`./http.ts`, Phase 8 M2) for the token/401 wiring
 * and `KnowHubApiError` (`./public.ts`) so every screen in this app checks the same
 * error shape regardless of which fetch helper produced it.
 */

async function readJsonBody(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

function extractErrorCode(body: unknown): string {
  const envelope = apiErrorEnvelopeSchema.safeParse(body);
  return envelope.success ? envelope.data.error.code : 'INTERNAL_ERROR';
}

function buildQuery(params: Record<string, string | undefined> = {}): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value.length > 0) {
      search.set(key, value);
    }
  }
  const query = search.toString();
  return query.length > 0 ? `?${query}` : '';
}

async function fetchAuthJson<T>(
  path: string,
  schema: ZodType<T>,
  options: { searchParams?: Record<string, string | undefined>; locale?: I18nLocale } = {},
): Promise<T> {
  const headers: Record<string, string> = {};
  if (options.locale) {
    headers['Accept-Language'] = options.locale;
  }
  const response = await apiFetch(`${path}${buildQuery(options.searchParams)}`, { headers });
  const body = await readJsonBody(response);
  if (!response.ok) {
    throw new KnowHubApiError(extractErrorCode(body));
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    throw new KnowHubApiError('INTERNAL_ERROR');
  }
  return parsed.data;
}

/** Same "resolve device locale, fall back to uz" rule as `./public.ts`'s private
 * `useActiveLocale` — duplicated locally rather than exported from that module, which is
 * outside this task's file scope (`mobile/src/api/public.ts` belongs to Phase 8 M4).
 * Exported (review MINOR 1) so screens format dates with the app's resolved locale
 * instead of `toLocaleDateString(undefined, …)`, which reads the DEVICE's OS locale —
 * not necessarily what the user picked inside the app. */
export function useActiveLocale(): I18nLocale {
  const { i18n } = useTranslation();
  const resolved = i18n.resolvedLanguage;
  const match = SUPPORTED_LOCALES.find((locale) => locale === resolved);
  return match ?? 'uz';
}

/** The signed-in caller's id, or `undefined` while signed out — folded into every
 * `['me', …]` query key below (review MAJOR B) so a SECOND account signing in on the
 * same device, without a full app restart, can never read the first account's cached
 * `/me/*` data: TanStack Query only serves a cache hit for an EXACT key match, so
 * `['me', userA, 'stats']` and `['me', userB, 'stats']` never collide. This alone does
 * not clear userA's entries from the cache when userA signs out — see
 * `useDropMeQueriesOnUserChange` below for that half. */
function useCurrentUserId(): string | undefined {
  return useAuthSession().user?.id;
}

/** `error.code` off any `KnowHubApiError` this module's hooks throw, or `INTERNAL_ERROR`
 * for anything else (a thrown non-`KnowHubApiError`, which `fetchAuthJson`/`fetchPublicJson`
 * never produce, but a screen's error boundary still needs a code for). */
export function profileErrorCode(error: unknown): string {
  return error instanceof KnowHubApiError ? error.code : 'INTERNAL_ERROR';
}

// ——— GET /me/roles ———

function useMyRoles(options: { enabled?: boolean } = {}) {
  const userId = useCurrentUserId();
  return useQuery({
    queryKey: ['me', userId, 'roles'],
    queryFn: () => fetchAuthJson('/v1/me/roles', meRolesResponseSchema),
    enabled: options.enabled ?? true,
  });
}

// ——— GET /me/stats ———

function useMyStats(options: { enabled?: boolean } = {}) {
  const userId = useCurrentUserId();
  return useQuery<MeStatsResponse>({
    queryKey: ['me', userId, 'stats'],
    queryFn: () => fetchAuthJson('/v1/me/stats', meStatsResponseSchema),
    enabled: options.enabled ?? true,
  });
}

/**
 * There is no single "my profile" endpoint (checked: `GET /users/me/verified-probe`,
 * `UsersAccountController`'s only route, carries no profile fields; docs/05-API.md names
 * none either). `name`/`email`/`emailVerified` therefore stay OUT of this hook's return —
 * they come from the already-hydrated better-auth session (`useAuthSession`,
 * `../auth/session.ts`), which `app/(tabs)/profile.tsx` already reads directly for its
 * signed-out/signed-in split. This hook composes the two REST-backed pieces instead:
 *
 * - `roles` — `GET /me/roles` (owner ruling R1, 2026-08-31).
 * - `totalPoints`/`rank` — `GET /me/stats`.
 *
 * Each fails into its own error code, same "one bad section doesn't blank the screen"
 * posture `web/`'s `ProfileComponent` uses. `enabled` (default `true`) lets a signed-out
 * caller hold both queries off rather than firing a request that only 401s — same
 * `useContentList`/`useTeacher` precedent (`./public.ts`).
 *
 * Returns only what a caller actually reads (review MINOR 2): `roles`' own loading/error
 * state isn't surfaced — the role-chip row in `app/(tabs)/profile.tsx` just renders
 * nothing extra until `roles` arrives, no spinner/error UI of its own — so
 * `rolesLoading`/`rolesErrorCode` aren't part of this return shape. `statsLoading`/
 * `statsErrorCode`/`refetchStats` ARE used, by the stats card's own error+retry branch.
 */
export function useMyProfile(options: { enabled?: boolean } = {}): {
  roles: UserRole[];
  totalPoints: number | null;
  rank: number | null;
  statsLoading: boolean;
  statsErrorCode: string | null;
  refetchStats: () => void;
} {
  const rolesQuery = useMyRoles(options);
  const statsQuery = useMyStats(options);

  return {
    roles: rolesQuery.data?.roles ?? [],
    totalPoints: statsQuery.data?.totalPoints ?? null,
    rank: statsQuery.data?.rank ?? null,
    statsLoading: statsQuery.isLoading,
    statsErrorCode: statsQuery.isError ? profileErrorCode(statsQuery.error) : null,
    refetchStats: () => void statsQuery.refetch(),
  };
}

// ——— GET /me/badges ———

/** Earned badges, cursor-paginated (docs/05-API.md § Scoring and gamification).
 * `name`/`description` resolve to the active device locale via `Accept-Language`, same
 * convention `useContentList`/`useContent` (`./public.ts`) already use. `enabled` — same
 * "don't fire while signed out" gate `useMyProfile` takes. */
export function useMyBadges(options: { enabled?: boolean } = {}) {
  const locale = useActiveLocale();
  const userId = useCurrentUserId();
  return useInfiniteQuery<MeBadgesResponse>({
    queryKey: ['me', userId, 'badges', locale],
    queryFn: ({ pageParam }) =>
      fetchAuthJson('/v1/me/badges', meBadgesResponseSchema, {
        locale,
        searchParams: { cursor: pageParam as string | undefined },
      }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) => (lastPage.meta.hasMore ? lastPage.meta.nextCursor : undefined),
    enabled: options.enabled ?? true,
  });
}

// ——— GET /me/certificates ———

/** The caller's own certificates, any status, cursor-paginated (docs/05-API.md §
 * Certificates). Every `*_snapshot` field — never locale-resolved, no `Accept-Language`.
 * `enabled` — same "don't fire while signed out" gate `useMyProfile` takes. */
export function useMyCertificates(options: { enabled?: boolean } = {}) {
  const userId = useCurrentUserId();
  return useInfiniteQuery<MeCertificatesResponse>({
    queryKey: ['me', userId, 'certificates'],
    queryFn: ({ pageParam }) =>
      fetchAuthJson('/v1/me/certificates', meCertificatesResponseSchema, {
        searchParams: { cursor: pageParam as string | undefined },
      }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) => (lastPage.meta.hasMore ? lastPage.meta.nextCursor : undefined),
    enabled: options.enabled ?? true,
  });
}

// ——— GET /certificates/{id}/download ———

export type CertificateDownload = { url: string };

/**
 * `GET /certificates/{id}/download` — auth + holder (docs/05-API.md § Certificates).
 * **This is a real `302` redirect to a short-lived signed MinIO URL, not the `202` the
 * original task brief guessed** — confirmed against both the doc (`"302 to a signed
 * MinIO URL, 5 min TTL"`) and `CertificatesController#download` (`@Redirect()`,
 * `{ url, statusCode: 302 }`). `409 CERTIFICATE_NOT_RENDERED` is the "not ready yet" case
 * (`CertificatesService#download`), never a `202`.
 *
 * `fetch` follows the redirect by default; `apiFetch(...).url` is then the FINAL
 * (MinIO) URL per the Fetch spec, which is all a native app needs to hand to
 * `Linking.openURL` — it never reads the response body, so it does not care that the
 * followed request's body is the PDF itself. (React Native's `fetch` is
 * `whatwg-fetch` over `XMLHttpRequest`, which cannot stream — the PDF bytes are pulled
 * into memory before this promise resolves either way, same as `web/`'s own
 * `responseType: 'blob'` download. Acceptable for a one-or-two-page certificate PDF;
 * not a concern this task's scope covers further.)
 *
 * **The `Authorization: Bearer <token>` header does NOT ride along on the followed
 * redirect** (review MINOR 3) — and that is the safe outcome, not a bug to route around.
 * The API's own host and MinIO's host differ, and both platforms' native networking
 * layers strip `Authorization` on a cross-host redirect by default: iOS's
 * `RCTHTTPRequestHandler` rebuilds the request in `willPerformHTTPRedirection` from the
 * redirect response alone, dropping the original request's headers; Android's OkHttp
 * (RN's underlying HTTP client there) has the same "strip auth headers across a
 * different host" redirect policy. Harmless here because the MinIO URL carries its OWN
 * auth in the query string (the presigned signature) — but this is platform networking
 * behaviour, not anything this module controls, and it can change on a React Native
 * version bump. Re-check this comment's claim after any RN upgrade that touches
 * networking.
 */
export function useCertificateDownload(certificateId: string) {
  return useMutation<CertificateDownload, KnowHubApiError>({
    mutationFn: async () => {
      const response = await apiFetch(
        `/v1/certificates/${encodeURIComponent(certificateId)}/download`,
      );
      if (!response.ok) {
        const body = await readJsonBody(response);
        throw new KnowHubApiError(extractErrorCode(body));
      }
      return { url: response.url };
    },
  });
}

// ——— GET /leaderboard ———

/**
 * `GET /leaderboard` — public, no auth required, but fetched `via apiFetch` per this
 * task's brief (a stray bearer header on a `@Public()` route is harmless — the backend
 * never reads it there). `scope`/`period` are validated through the same discriminated
 * `leaderboardQuerySchema` the web app's `ScoringApiService.leaderboard` uses, so an
 * invalid `scope`/`scopeId` combination fails inside `queryFn` as a normal query error
 * rather than throwing at render time (`useContentList`'s precedent, `./public.ts`).
 */
export function useLeaderboard(
  scope: LeaderboardScope,
  period: LeaderboardPeriod,
  scopeId?: string,
) {
  return useInfiniteQuery<LeaderboardResponse>({
    queryKey: ['leaderboard', scope, scopeId, period],
    queryFn: ({ pageParam }) => {
      const candidate = scope === 'global' ? { scope, period } : { scope, scopeId, period };
      const parsed = leaderboardQuerySchema.safeParse(candidate);
      if (!parsed.success) {
        throw new KnowHubApiError('VALIDATION_FAILED');
      }
      const searchParams: Record<string, string | undefined> = {
        scope: parsed.data.scope,
        period: parsed.data.period,
        cursor: pageParam as string | undefined,
      };
      if (parsed.data.scope !== 'global') {
        searchParams.scopeId = parsed.data.scopeId;
      }
      return fetchAuthJson('/v1/leaderboard', leaderboardResponseSchema, { searchParams });
    },
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) => (lastPage.meta.hasMore ? lastPage.meta.nextCursor : undefined),
  });
}

// ——— GET /certificates/verify/{code} — public ———

/** `GET /certificates/verify/{code}` — public, unauthenticated, rate-limited
 * (docs/05-API.md § Certificates). Goes through `./public.ts`'s `fetchPublicJson`, the
 * SAME public helper `useTeacher`/`useContent` use — a certificate scan/share link must
 * work for a signed-out reader, not just an app user. */
export function useVerifyCertificate(code: string | undefined) {
  const locale = useActiveLocale();
  return useQuery<VerifyCertificateResponse>({
    queryKey: ['certificates', 'verify', code],
    queryFn: () =>
      fetchPublicJson(
        `/v1/certificates/verify/${encodeURIComponent(code ?? '')}`,
        verifyCertificateResponseSchema,
        { locale },
      ),
    enabled: code !== undefined && code.length > 0,
  });
}

// ——— User-scoped cache cleanup (review MAJOR B) ———

/**
 * The other half of the cross-user cache fix `useCurrentUserId` starts: folding the
 * user id into every `['me', …]` query key stops a NEW session from reading the OLD
 * session's cache under an identical key, but it does not by itself remove the old
 * entries — `gcTime` would eventually do that, but "eventually" is not good enough on a
 * shared device where a second student signs in right after the first signs out.
 *
 * Called exactly once, from `app/_layout.tsx` (the one place already inside both the
 * `QueryClientProvider` and the auth session tree) — not per-screen, since one
 * subscription for the whole app is what's needed, not one per mounted profile screen.
 * Fires `queryClient.removeQueries({ queryKey: ['me'] })` — matches EVERY `['me', …]`
 * key regardless of which user id it carries — on every change of the signed-in user id,
 * including to `null` (sign-out) and from one id straight to a different one (a second
 * account signing in without an app restart in between).
 */
export function useDropMeQueriesOnUserChange(): void {
  const queryClient = useQueryClient();
  const userId = useCurrentUserId() ?? null;

  useEffect(() => {
    queryClient.removeQueries({ queryKey: ['me'] });
    // `queryClient` is the one instance `app/_layout.tsx` constructs for the app's whole
    // lifetime (one `QueryClientProvider`) — intentionally not a dependency, so this
    // effect re-fires on a `userId` change alone, not on every render (this project has
    // no `eslint-plugin-react-hooks` configured to flag the omission either way).
  }, [userId]);
}
