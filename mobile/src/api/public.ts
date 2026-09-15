import {
  apiErrorEnvelopeSchema,
  contentDetailResponseSchema,
  contentListResponseSchema,
  teacherPublicProfileSchema,
  type ContentDetailResponse,
  type ContentListResponse,
  type ContentType,
  type TeacherPublicProfile,
} from '@knowhub/contracts';
import type { I18nLocale } from '@knowhub/i18n';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { ZodType } from 'zod';

import { API_URL } from '../config';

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

export interface ContentListFilters {
  type?: ContentType;
  categoryId?: string;
  tag?: string;
  authorId?: string;
  q?: string;
}

/** Active i18n locale, read from `react-i18next` — the same locale the UI is rendered in
 * is what `Accept-Language` requests (docs/03-ARCHITECTURE.md § i18n). */
function useActiveLocale(): I18nLocale {
  const { i18n } = useTranslation();
  return (i18n.resolvedLanguage as I18nLocale | undefined) ?? 'uz';
}

/** `GET /content` — infinite query over the opaque cursor (docs/05-API.md § Success —
 * collections). `filters` changing resets the query (it's part of the query key). */
export function useContentList(filters: ContentListFilters = {}) {
  const locale = useActiveLocale();
  return useInfiniteQuery<ContentListResponse>({
    queryKey: ['content', 'list', locale, filters],
    queryFn: ({ pageParam }) =>
      fetchPublicJson('/v1/content', contentListResponseSchema, {
        locale,
        searchParams: {
          ...filters,
          limit: CONTENT_LIST_LIMIT,
          cursor: pageParam as string | undefined,
        },
      }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) => (lastPage.meta.hasMore ? lastPage.meta.nextCursor : undefined),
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
