import type {
  AccessLevel,
  ContentStatus,
  ContentType,
  LocaleCode,
  VideoProvider,
} from '@knowhub/contracts';

/** Mirrors `backend/src/content/content.dto.ts` — authoring responses are not in contracts yet. */

export type ContentTranslationSummary = {
  locale: LocaleCode;
  title: string;
  slug: string;
  summary: string | null;
};

export type ContentAuthoringItem = {
  id: string;
  type: ContentType;
  status: ContentStatus;
  categoryId: string;
  authorId: string;
  coverMediaId: string | null;
  videoProvider: VideoProvider | null;
  videoUrl: string | null;
  videoId: string | null;
  videoDurationSeconds: number | null;
  accessLevel: AccessLevel;
  originalLocale: LocaleCode;
  readingTimeMinutes: number | null;
  viewCount: number;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
  translations: ContentTranslationSummary[];
};

export type ContentMineQuery = {
  limit?: number;
  cursor?: string;
};

export type ContentMineResponse = {
  data: ContentAuthoringItem[];
  meta: {
    nextCursor: string | null;
    hasMore: boolean;
  };
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function readString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function readNullableString(value: unknown): string | null {
  if (value === null) {
    return null;
  }
  return readString(value) ?? null;
}

function readNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function parseTranslationSummary(raw: unknown): ContentTranslationSummary | null {
  if (!isRecord(raw)) {
    return null;
  }
  const locale = readString(raw['locale']);
  const title = readString(raw['title']);
  const slug = readString(raw['slug']);
  if (!locale || !title || !slug) {
    return null;
  }
  const summary = raw['summary'];
  if (summary !== null && typeof summary !== 'string') {
    return null;
  }
  return { locale: locale as LocaleCode, title, slug, summary: summary as string | null };
}

export function parseContentAuthoringItem(raw: unknown): ContentAuthoringItem {
  if (!isRecord(raw)) {
    throw new Error('INVALID_AUTHORING_ITEM');
  }
  const id = readString(raw['id']);
  const type = readString(raw['type']);
  const status = readString(raw['status']);
  const categoryId = readString(raw['categoryId']);
  const authorId = readString(raw['authorId']);
  const accessLevel = readString(raw['accessLevel']);
  const originalLocale = readString(raw['originalLocale']);
  const viewCount = readNumber(raw['viewCount']);
  const createdAt = readString(raw['createdAt']);
  const updatedAt = readString(raw['updatedAt']);
  const translationsRaw = raw['translations'];
  if (
    !id ||
    !type ||
    !status ||
    !categoryId ||
    !authorId ||
    !accessLevel ||
    !originalLocale ||
    viewCount === undefined ||
    !createdAt ||
    !updatedAt ||
    !Array.isArray(translationsRaw)
  ) {
    throw new Error('INVALID_AUTHORING_ITEM');
  }
  const translations = translationsRaw
    .map((row) => parseTranslationSummary(row))
    .filter((row): row is ContentTranslationSummary => row !== null);

  const coverMediaId = raw['coverMediaId'];
  if (coverMediaId !== null && typeof coverMediaId !== 'string') {
    throw new Error('INVALID_AUTHORING_ITEM');
  }

  return {
    id,
    type: type as ContentType,
    status: status as ContentStatus,
    categoryId,
    authorId,
    coverMediaId: coverMediaId as string | null,
    videoProvider: readNullableString(raw['videoProvider']) as VideoProvider | null,
    videoUrl: readNullableString(raw['videoUrl']),
    videoId: readNullableString(raw['videoId']),
    videoDurationSeconds: readNumber(raw['videoDurationSeconds']) ?? null,
    accessLevel: accessLevel as AccessLevel,
    originalLocale: originalLocale as LocaleCode,
    readingTimeMinutes: readNumber(raw['readingTimeMinutes']) ?? null,
    viewCount,
    publishedAt: readNullableString(raw['publishedAt']),
    createdAt,
    updatedAt,
    translations,
  };
}

export function parseContentMineResponse(raw: unknown): ContentMineResponse {
  if (!isRecord(raw) || !Array.isArray(raw['data']) || !isRecord(raw['meta'])) {
    throw new Error('INVALID_MINE_RESPONSE');
  }
  const hasMore = raw['meta']['hasMore'];
  const nextCursor = raw['meta']['nextCursor'];
  if (typeof hasMore !== 'boolean') {
    throw new Error('INVALID_MINE_RESPONSE');
  }
  // The backend always sends `hasMore`, but omits `nextCursor` entirely on the
  // last page, so `undefined` here means "no more pages" — the same as an
  // explicit `null`.
  if (nextCursor !== undefined && nextCursor !== null && typeof nextCursor !== 'string') {
    throw new Error('INVALID_MINE_RESPONSE');
  }
  return {
    data: raw['data'].map((row) => parseContentAuthoringItem(row)),
    meta: { hasMore, nextCursor: (nextCursor ?? null) as string | null },
  };
}
