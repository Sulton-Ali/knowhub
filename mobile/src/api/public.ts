import {
  apiErrorEnvelopeSchema,
  contentDetailResponseSchema,
  contentListQuerySchema,
  contentListResponseSchema,
  teacherPublicProfileSchema,
  type ContentDetailResponse,
  type ContentListQuery,
  type ContentListResponse,
  type TeacherPublicProfile,
} from '@knowhub/contracts';
import type { I18nLocale } from '@knowhub/i18n';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { ZodType } from 'zod';

import { API_URL } from '../config';
import { SUPPORTED_LOCALES } from '../i18n-locales';

/**
 * Public GET fetch helper for `mobile/` (docs/05-API.md § Content — public reads,
 * § Teachers). No auth — these routes are `@Public()` and need no
 * `Authorization` header, unlike `mobile/src/api/http.ts` (Phase 8 M2, out of this
 * task's scope).
 */

/** `error.code` from the API envelope (docs/05-API.md § Errors), or `INTERNAL_ERROR` when
 * the body isn't the documented shape (network failure, non-JSON response, etc). */
export class KnowHubApiError extends Error {
  readonly code: string;

  constructor(code: string) {
    super(`KnowHub API error: ${code}`);
    this.name = 'KnowHubApiError';
    this.code = code;
  }
}

function buildUrl(path: string, searchParams?: Record<string, string | undefined>): string {
  const url = new URL(path, API_URL);
  if (searchParams) {
    for (const [key, value] of Object.entries(searchParams)) {
      if (value !== undefined && value.length > 0) {
        url.searchParams.set(key, value);
      }
    }
  }
  return url.toString();
}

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

/**
 * Fetches `path` against `API_URL`, sets `Accept-Language` from the active locale, and
 * parses the response with `schema`. Throws {@link KnowHubApiError} on a non-2xx response
 * (using the error envelope's `code`) or when the 2xx body fails the Zod parse (surfaced
 * as `INTERNAL_ERROR` — a shape the client doesn't recognise, not a documented API error).
 */
export async function fetchPublicJson<T>(
  path: string,
  schema: ZodType<T>,
  options: { locale: I18nLocale; searchParams?: Record<string, string | undefined> },
): Promise<T> {
  const response = await fetch(buildUrl(path, options.searchParams), {
    headers: {
      Accept: 'application/json',
      'Accept-Language': options.locale,
    },
  });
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

const CONTENT_LIST_LIMIT = '20';

/** `GET /content` query filters — the contract type verbatim (docs/05-API.md § Content —
 * public reads). `useContentList` adds `limit`/`cursor` on top for pagination; those two
 * aren't part of `contentListQuerySchema` itself (the backend's own
 * `contentPublicListQuerySchema` extends it the same way, but isn't exported from
 * `@knowhub/contracts`). */
export type ContentListFilters = ContentListQuery;

/** Active i18n locale, read from `react-i18next` — the same locale the UI is rendered in
 * is what `Accept-Language` requests (docs/03-ARCHITECTURE.md § i18n). Validated against
 * `SUPPORTED_LOCALES`: `i18next.resolvedLanguage` can resolve to a regional variant (e.g.
 * a device reporting `en-US`) that the backend's exact `uz | ru | en` enum wouldn't
 * recognise — falls back to `uz` the same way an unset locale does. */
function useActiveLocale(): I18nLocale {
  const { i18n } = useTranslation();
  const resolved = i18n.resolvedLanguage;
  const match = SUPPORTED_LOCALES.find((locale) => locale === resolved);
  return match ?? 'uz';
}

/** `GET /content` — infinite query over the opaque cursor (docs/05-API.md § Success —
 * collections). `filters` changing resets the query (it's part of the query key).
 * `enabled` lets a caller (e.g. the teacher profile screen, filtering by `authorId`) hold
 * off fetching until it actually has a value to filter by, the same way
 * `useContent`/`useRelated`/`useTeacher` already gate on their own id/slug param.
 *
 * `filters` is validated through `contentListQuerySchema` **inside `queryFn`**, not in
 * the hook body — `filters` can carry a raw, unvalidated route param (`authorId` on the
 * teacher screen is the route's `id` verbatim, not necessarily a UUID: a deep-link typo
 * or a stale link reaches this hook with no client-side check first). `.parse()` in the
 * hook body throws synchronously at RENDER time, crashing the whole screen; throwing
 * inside `queryFn` instead becomes a normal query error (`isError`/`error`, the exact
 * shape `ErrorState` already renders everywhere else) — same defensive shape check
 * `web/`'s `ContentApiService.list` does, just moved to where a failure is recoverable
 * (phase-8/m4 review round 3). */
export function useContentList(
  filters: ContentListFilters = {},
  options: { enabled?: boolean } = {},
) {
  const locale = useActiveLocale();
  return useInfiniteQuery<ContentListResponse>({
    queryKey: ['content', 'list', locale, filters],
    queryFn: ({ pageParam }) => {
      const parsed = contentListQuerySchema.safeParse(filters);
      if (!parsed.success) {
        throw new KnowHubApiError('VALIDATION_FAILED');
      }
      return fetchPublicJson('/v1/content', contentListResponseSchema, {
        locale,
        searchParams: {
          ...parsed.data,
          limit: CONTENT_LIST_LIMIT,
          cursor: pageParam as string | undefined,
        },
      });
    },
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) => (lastPage.meta.hasMore ? lastPage.meta.nextCursor : undefined),
    enabled: options.enabled ?? true,
  });
}

/** `GET /content/{slug}` by slug, in the active locale. */
export function useContent(slug: string | undefined) {
  const locale = useActiveLocale();
  return useQuery<ContentDetailResponse>({
    queryKey: ['content', 'detail', locale, slug],
    queryFn: () =>
      fetchPublicJson(
        `/v1/content/${encodeURIComponent(slug ?? '')}`,
        contentDetailResponseSchema,
        {
          locale,
        },
      ),
    enabled: slug !== undefined && slug.length > 0,
  });
}

/** `GET /content/{id}/related` — same category, overlapping tags. */
export function useRelated(id: string | undefined) {
  const locale = useActiveLocale();
  return useQuery<ContentListResponse>({
    queryKey: ['content', 'related', locale, id],
    queryFn: () =>
      fetchPublicJson(
        `/v1/content/${encodeURIComponent(id ?? '')}/related`,
        contentListResponseSchema,
        { locale },
      ),
    enabled: id !== undefined && id.length > 0,
  });
}

/** `GET /teachers/{id}` — profile plus their published content. */
export function useTeacher(id: string | undefined) {
  const locale = useActiveLocale();
  return useQuery<TeacherPublicProfile>({
    queryKey: ['teacher', locale, id],
    queryFn: () =>
      fetchPublicJson(`/v1/teachers/${encodeURIComponent(id ?? '')}`, teacherPublicProfileSchema, {
        locale,
      }),
    enabled: id !== undefined && id.length > 0,
  });
}
