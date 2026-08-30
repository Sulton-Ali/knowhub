import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import {
  ErrorCode,
  type ContentDetailResponse,
  type ContentGalleryItem,
  type ContentListItem,
  type ContentListQuery,
  type ContentPublicCover,
  type LocaleCode,
  type TeacherPublicProfile,
  type TeacherPublicSummary,
  type TeachersPublicListQuery,
} from '@knowhub/contracts';

import type { Env } from '../config/env.schema';

import {
  buildCursorPage,
  clampCursorLimit,
  decodeCursor,
  type CursorPageResult,
} from '../http/cursor-pagination';
import { ContentMediaService } from './content-media.service';
import { resolveContentTranslation } from './content-locale';
import { throwContentDomainError } from './content-domain.error';
import {
  ContentRepository,
  type ContentItemRow,
  type ContentTranslationRow,
} from './content.repository';
import type { ContentPublicListQuery } from './content.dto';
import { buildPublicCoverMap, indexReadyCoverBundles } from './content-public-cover';

function toIso(value: Date | null): string | null {
  return value === null ? null : value.toISOString();
}

function assertAuthorIdUuid(authorId: string): string {
  const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  if (!uuidRe.test(authorId)) {
    throw new Error(`authorId is not uuid-shaped: ${authorId}`);
  }
  return authorId;
}

function mapListItem(
  row: ContentItemRow,
  resolved: NonNullable<ReturnType<typeof resolveContentTranslation>>,
  cover: ContentPublicCover | undefined,
): ContentListItem {
  return {
    id: row.id,
    type: row.type,
    categoryId: row.categoryId,
    authorId: assertAuthorIdUuid(row.authorId),
    coverMediaId: row.coverMediaId,
    accessLevel: row.accessLevel as ContentListItem['accessLevel'],
    originalLocale: row.originalLocale,
    locale: resolved.locale,
    translationFallback: resolved.translationFallback,
    title: resolved.translation.title,
    slug: resolved.translation.slug,
    summary: resolved.translation.summary,
    readingTimeMinutes: row.readingTimeMinutes,
    viewCount: row.viewCount,
    publishedAt: toIso(row.publishedAt),
    ...(cover !== undefined ? { cover } : {}),
  };
}

function mapDetail(
  row: ContentItemRow,
  resolved: NonNullable<ReturnType<typeof resolveContentTranslation>>,
  cover: ContentPublicCover | undefined,
  gallery: ContentGalleryItem[],
): ContentDetailResponse {
  const bodyHtml = resolved.translation.bodyHtml ?? '';
  return {
    id: row.id,
    type: row.type,
    status: row.status,
    categoryId: row.categoryId,
    authorId: assertAuthorIdUuid(row.authorId),
    coverMediaId: row.coverMediaId,
    videoProvider: row.videoProvider,
    videoUrl: row.videoUrl as ContentDetailResponse['videoUrl'],
    videoId: row.videoId,
    videoDurationSeconds: row.videoDurationSeconds,
    accessLevel: row.accessLevel as ContentDetailResponse['accessLevel'],
    originalLocale: row.originalLocale,
    locale: resolved.locale,
    translationFallback: resolved.translationFallback,
    title: resolved.translation.title,
    slug: resolved.translation.slug,
    summary: resolved.translation.summary,
    bodyHtml,
    readingTimeMinutes: row.readingTimeMinutes,
    viewCount: row.viewCount,
    publishedAt: toIso(row.publishedAt),
    ...(cover !== undefined ? { cover } : {}),
    gallery,
  };
}

@Injectable()
export class ContentPublicService {
  private readonly logger = new Logger(ContentPublicService.name);

  constructor(
    private readonly repository: ContentRepository,
    private readonly config: ConfigService<Env, true>,
    private readonly contentMedia: ContentMediaService,
  ) {}

  private async loadCoverByMediaId(
    coverMediaId: string | null,
  ): Promise<ContentPublicCover | undefined> {
    if (coverMediaId === null) {
      return undefined;
    }
    const map = await this.loadCoversByMediaIds([coverMediaId]);
    return map.get(coverMediaId);
  }

  private async loadCoversByMediaIds(
    mediaIds: readonly (string | null | undefined)[],
  ): Promise<Map<string, ContentPublicCover>> {
    const unique = [
      ...new Set(mediaIds.filter((id): id is string => typeof id === 'string' && id.length > 0)),
    ];
    if (unique.length === 0) {
      return new Map();
    }
    const rows = await this.repository.listReadyCoverVariantsForMediaIds(unique);
    const bundles = indexReadyCoverBundles(rows);
    const baseUrl = this.config.get('S3_PUBLIC_BASE_URL', { infer: true });
    return buildPublicCoverMap(bundles.values(), baseUrl);
  }

  private decodePublishedCursor(cursor: string): { publishedAt: Date; id: string } {
    const payload = decodeCursor(cursor);
    const publishedAtRaw = payload['publishedAt'];
    const idRaw = payload['id'];
    if (typeof publishedAtRaw !== 'string' || typeof idRaw !== 'string') {
      throwContentDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: [{ path: 'cursor', code: 'INVALID_CURSOR' }],
      });
    }
    const publishedAt = new Date(publishedAtRaw);
    if (Number.isNaN(publishedAt.getTime())) {
      throwContentDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: [{ path: 'cursor', code: 'INVALID_CURSOR' }],
      });
    }
    return { publishedAt, id: idRaw };
  }

  private assertReadableAccess(row: ContentItemRow, viewerUserId: string | undefined): void {
    if (row.accessLevel === 'registered' && viewerUserId === undefined) {
      throwContentDomainError(ErrorCode.ACCESS_DENIED);
    }
  }

  private mapRowsToListItems(
    rows: ContentItemRow[],
    translationsByContentId: Map<string, ContentTranslationRow[]>,
    requestedLocale: LocaleCode,
    coversByMediaId: Map<string, ContentPublicCover>,
  ): ContentListItem[] {
    const items: ContentListItem[] = [];
    for (const row of rows) {
      const translations = translationsByContentId.get(row.id) ?? [];
      const resolved = resolveContentTranslation(translations, requestedLocale, row.originalLocale);
      if (resolved === undefined) {
        continue;
      }
      const cover = row.coverMediaId !== null ? coversByMediaId.get(row.coverMediaId) : undefined;
      items.push(mapListItem(row, resolved, cover));
    }
    return items;
  }

  async listPublished(
    query: ContentPublicListQuery,
    filters: ContentListQuery,
    requestedLocale: LocaleCode,
    viewerUserId: string | undefined,
  ): Promise<CursorPageResult<ContentListItem>> {
    const limit = clampCursorLimit(query.limit);

    let after: { publishedAt: Date; id: string } | undefined;
    if (query.cursor !== undefined && query.cursor.trim().length > 0) {
      after = this.decodePublishedCursor(query.cursor);
    }

    const rows = await this.repository.listPublishedPublic({
      limit: limit + 1,
      after,
      type: filters.type,
      categoryId: filters.categoryId,
      tagSlug: filters.tag,
      authorId: filters.authorId,
      q: filters.q,
      authenticated: viewerUserId !== undefined,
    });

    const contentIds = rows.map((row) => row.id);
    const translationRows = await this.repository.listTranslationsForContentIds(contentIds);
    const translationsByContentId = new Map<string, ContentTranslationRow[]>();
    for (const tr of translationRows) {
      const list = translationsByContentId.get(tr.contentId) ?? [];
      list.push(tr);
      translationsByContentId.set(tr.contentId, list);
    }

    const coversByMediaId = await this.loadCoversByMediaIds(rows.map((row) => row.coverMediaId));

    const mapped = this.mapRowsToListItems(
      rows,
      translationsByContentId,
      requestedLocale,
      coversByMediaId,
    );

    return buildCursorPage({
      items: mapped,
      limit,
      toCursorPayload: (item) => {
        const row = rows.find((r) => r.id === item.id);
        if (row?.publishedAt === null || row?.publishedAt === undefined) {
          throw new Error('published item missing publishedAt');
        }
        return { publishedAt: row.publishedAt.toISOString(), id: item.id };
      },
    });
  }

  async getBySlug(
    slug: string,
    requestedLocale: LocaleCode,
    viewerUserId: string | undefined,
  ): Promise<ContentDetailResponse> {
    const match = await this.repository.findPublishedBySlug(slug, requestedLocale);
    if (match === undefined) {
      throwContentDomainError(ErrorCode.NOT_FOUND);
    }

    this.assertReadableAccess(match.item, viewerUserId);

    const translations = await this.repository.listTranslations(match.item.id);
    const resolved = resolveContentTranslation(
      translations,
      requestedLocale,
      match.item.originalLocale,
    );
    if (resolved === undefined) {
      throwContentDomainError(ErrorCode.NOT_FOUND);
    }

    const cover = await this.loadCoverByMediaId(match.item.coverMediaId);
    const gallery = await this.contentMedia.hydrateGallery(match.item.id);
    const detail = mapDetail(match.item, resolved, cover, gallery);

    setImmediate(() => {
      void this.repository.incrementViewCount(match.item.id).catch((error: unknown) => {
        this.logger.warn(
          `view_count increment failed for ${match.item.id}: ${error instanceof Error ? error.message : String(error)}`,
        );
      });
    });

    return detail;
  }

  async listRelated(
    contentId: string,
    requestedLocale: LocaleCode,
    viewerUserId: string | undefined,
    limitRaw: number | undefined,
  ): Promise<ContentListItem[]> {
    const source = await this.repository.findPublishedItemById(contentId);
    if (source === undefined) {
      throwContentDomainError(ErrorCode.NOT_FOUND);
    }

    this.assertReadableAccess(source, viewerUserId);

    const limit = clampCursorLimit(limitRaw ?? 10);
    const sourceTagIds = new Set(await this.repository.listTagIdsForContent(contentId));

    const candidateLimit = Math.min(limit * 5, 100);
    const candidates = await this.repository.listRelatedPublished(
      contentId,
      source.categoryId,
      candidateLimit,
      viewerUserId !== undefined,
    );

    const candidateIds = candidates.map((row) => row.id);
    const tagRows = await this.repository.listTagIdsForContentIds(candidateIds);
    const tagsByContent = new Map<string, Set<string>>();
    for (const row of tagRows) {
      const set = tagsByContent.get(row.contentId) ?? new Set<string>();
      set.add(row.tagId);
      tagsByContent.set(row.contentId, set);
    }

    const scored = candidates
      .map((row) => {
        const tags = tagsByContent.get(row.id) ?? new Set<string>();
        let overlap = 0;
        for (const tagId of sourceTagIds) {
          if (tags.has(tagId)) {
            overlap += 1;
          }
        }
        return { row, overlap };
      })
      .sort((a, b) => {
        if (b.overlap !== a.overlap) {
          return b.overlap - a.overlap;
        }
        const aPub = a.row.publishedAt?.getTime() ?? 0;
        const bPub = b.row.publishedAt?.getTime() ?? 0;
        if (bPub !== aPub) {
          return bPub - aPub;
        }
        return b.row.id.localeCompare(a.row.id);
      })
      .slice(0, limit)
      .map((entry) => entry.row);

    const translationRows = await this.repository.listTranslationsForContentIds(
      scored.map((row) => row.id),
    );
    const translationsByContentId = new Map<string, ContentTranslationRow[]>();
    for (const tr of translationRows) {
      const list = translationsByContentId.get(tr.contentId) ?? [];
      list.push(tr);
      translationsByContentId.set(tr.contentId, list);
    }

    const coversByMediaId = await this.loadCoversByMediaIds(scored.map((row) => row.coverMediaId));

    return this.mapRowsToListItems(
      scored,
      translationsByContentId,
      requestedLocale,
      coversByMediaId,
    );
  }

  async getTeacherProfile(
    teacherId: string,
    requestedLocale: LocaleCode,
    viewerUserId: string | undefined,
    contentLimitRaw: number | undefined,
  ): Promise<TeacherPublicProfile> {
    const teacher = await this.repository.findVerifiedTeacherById(teacherId);
    if (teacher === undefined) {
      throwContentDomainError(ErrorCode.NOT_FOUND);
    }

    const contentPage = await this.listPublished(
      { limit: contentLimitRaw ?? 20 },
      { authorId: teacherId as ContentListQuery['authorId'] },
      requestedLocale,
      viewerUserId,
    );

    return {
      id: teacherId as TeacherPublicProfile['id'],
      firstName: teacher.firstName,
      lastName: teacher.lastName,
      displayName: teacher.displayName,
      headline: teacher.headline,
      avatarMediaId: teacher.avatarMediaId,
      followerCount: teacher.followerCount,
      content: contentPage,
    };
  }

  async listTeachers(
    query: TeachersPublicListQuery,
  ): Promise<CursorPageResult<TeacherPublicSummary>> {
    const limit = clampCursorLimit(query.limit);

    let after: { followerCount: number; userId: string } | undefined;
    if (query.cursor !== undefined && query.cursor.trim().length > 0) {
      const payload = decodeCursor(query.cursor);
      const followerCountRaw = payload['followerCount'];
      const userIdRaw = payload['userId'];
      if (typeof followerCountRaw !== 'number' || typeof userIdRaw !== 'string') {
        throwContentDomainError(ErrorCode.VALIDATION_FAILED, {
          fields: [{ path: 'cursor', code: 'INVALID_CURSOR' }],
        });
      }
      if (!Number.isInteger(followerCountRaw) || followerCountRaw < 0) {
        throwContentDomainError(ErrorCode.VALIDATION_FAILED, {
          fields: [{ path: 'cursor', code: 'INVALID_CURSOR' }],
        });
      }
      after = { followerCount: followerCountRaw, userId: userIdRaw };
    }

    const rows = await this.repository.listVerifiedTeachers({
      limit: limit + 1,
      after,
    });

    const items: TeacherPublicSummary[] = rows.map((row) => ({
      id: row.userId as TeacherPublicSummary['id'],
      firstName: row.firstName,
      lastName: row.lastName,
      displayName: row.displayName,
      headline: row.headline,
      avatarMediaId: row.avatarMediaId,
      followerCount: row.followerCount,
    }));

    return buildCursorPage({
      items,
      limit,
      // Keyset: ORDER BY follower_count DESC, user_id DESC (see ContentRepository.listVerifiedTeachers).
      toCursorPayload: (item) => ({
        followerCount: item.followerCount,
        userId: item.id,
      }),
    });
  }
}
