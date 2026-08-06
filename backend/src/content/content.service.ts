import { Injectable } from '@nestjs/common';

import {
  ErrorCode,
  type CreateContentRequest,
  type LocaleCode,
  type PatchContentRequest,
  type UpsertTranslationRequest,
} from '@knowhub/contracts';

import {
  buildCursorPage,
  clampCursorLimit,
  decodeCursor,
  type CursorPageResult,
} from '../http/cursor-pagination';
import { MediaRepository } from '../media/media.repository';
import { processRichText } from './rich-text/process';
import { generateSlug } from './slug';
import { parseVideoUrl } from './video-url';
import { assertContentOwner, throwContentDomainError } from './content-domain.error';
import {
  ContentRepository,
  type ContentItemRow,
  type ContentTranslationRow,
} from './content.repository';
import type { ContentAuthoringDetail, ContentAuthoringItem, ContentMineQuery } from './content.dto';

function computeReadingTimeMinutes(bodyText: string): number | null {
  const trimmed = bodyText.trim();
  if (trimmed.length === 0) {
    return null;
  }
  const words = trimmed.split(/\s+/).length;
  return Math.max(1, Math.ceil(words / 200));
}

function toIso(value: Date | null): string | null {
  return value === null ? null : value.toISOString();
}

function groupTranslationsByContentId(
  rows: ContentTranslationRow[],
): Map<string, ContentTranslationRow[]> {
  const map = new Map<string, ContentTranslationRow[]>();
  for (const row of rows) {
    const list = map.get(row.contentId) ?? [];
    list.push(row);
    map.set(row.contentId, list);
  }
  return map;
}

function mapItemRow(
  row: ContentItemRow,
  translations: Awaited<ReturnType<ContentRepository['listTranslations']>>,
): ContentAuthoringItem {
  return {
    id: row.id,
    type: row.type,
    status: row.status,
    categoryId: row.categoryId,
    authorId: row.authorId,
    coverMediaId: row.coverMediaId,
    videoProvider: row.videoProvider,
    videoUrl: row.videoUrl as ContentAuthoringItem['videoUrl'],
    videoId: row.videoId,
    videoDurationSeconds: row.videoDurationSeconds,
    accessLevel: row.accessLevel as ContentAuthoringItem['accessLevel'],
    originalLocale: row.originalLocale,
    readingTimeMinutes: row.readingTimeMinutes,
    viewCount: row.viewCount,
    publishedAt: toIso(row.publishedAt),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    translations: translations.map((tr) => ({
      locale: tr.locale,
      title: tr.title,
      slug: tr.slug,
      summary: tr.summary,
    })),
  };
}

function mapAuthoringDetailRow(
  row: ContentItemRow,
  translations: ContentTranslationRow[],
): ContentAuthoringDetail {
  return {
    id: row.id,
    type: row.type,
    status: row.status,
    categoryId: row.categoryId,
    authorId: row.authorId,
    coverMediaId: row.coverMediaId,
    videoProvider: row.videoProvider,
    videoUrl: row.videoUrl as ContentAuthoringDetail['videoUrl'],
    videoId: row.videoId,
    videoDurationSeconds: row.videoDurationSeconds,
    accessLevel: row.accessLevel as ContentAuthoringDetail['accessLevel'],
    originalLocale: row.originalLocale,
    readingTimeMinutes: row.readingTimeMinutes,
    viewCount: row.viewCount,
    publishedAt: toIso(row.publishedAt),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    translations: translations.map((tr) => ({
      locale: tr.locale,
      title: tr.title,
      slug: tr.slug,
      summary: tr.summary,
      bodyJson: tr.bodyJson as ContentAuthoringDetail['translations'][number]['bodyJson'],
    })),
  };
}

@Injectable()
export class ContentService {
  constructor(
    private readonly repository: ContentRepository,
    private readonly mediaRepository: MediaRepository,
  ) {}

  private assertDraftEditable(row: ContentItemRow): void {
    if (row.status !== 'draft') {
      throwContentDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: [{ path: 'status', code: 'NOT_EDITABLE' }],
      });
    }
  }

  private async loadOwnedItem(contentId: string, userId: string): Promise<ContentItemRow> {
    const row = await this.repository.findItemById(contentId);
    if (row === undefined) {
      throwContentDomainError(ErrorCode.NOT_FOUND);
    }
    assertContentOwner(row.authorId, userId);
    return row;
  }

  async createDraft(authorId: string, body: CreateContentRequest): Promise<ContentAuthoringItem> {
    let videoProvider: ContentItemRow['videoProvider'] = null;
    let videoUrl: string | null = null;
    let videoId: string | null = null;

    if (body.type === 'video') {
      const parsed = parseVideoUrl(body.videoUrl);
      videoProvider = parsed.provider;
      videoUrl = body.videoUrl;
      videoId = parsed.videoId;
    }

    const row = await this.repository.insertItem({
      authorId,
      categoryId: body.categoryId,
      type: body.type,
      originalLocale: body.originalLocale,
      accessLevel: body.accessLevel,
      videoProvider,
      videoUrl,
      videoId,
    });

    return mapItemRow(row, []);
  }

  async listMine(
    authorId: string,
    query: ContentMineQuery,
  ): Promise<CursorPageResult<ContentAuthoringItem>> {
    const limit = clampCursorLimit(query.limit);

    let after: { updatedAt: Date; id: string } | undefined;
    if (query.cursor !== undefined && query.cursor.trim().length > 0) {
      const payload = decodeCursor(query.cursor);
      const updatedAtRaw = payload['updatedAt'];
      const idRaw = payload['id'];
      if (typeof updatedAtRaw !== 'string' || typeof idRaw !== 'string') {
        throwContentDomainError(ErrorCode.VALIDATION_FAILED, {
          fields: [{ path: 'cursor', code: 'INVALID_CURSOR' }],
        });
      }
      const updatedAt = new Date(updatedAtRaw);
      if (Number.isNaN(updatedAt.getTime())) {
        throwContentDomainError(ErrorCode.VALIDATION_FAILED, {
          fields: [{ path: 'cursor', code: 'INVALID_CURSOR' }],
        });
      }
      after = { updatedAt, id: idRaw };
    }

    const rows = await this.repository.listItemsByAuthorPaginated({
      authorId,
      limit: limit + 1,
      after,
    });

    const contentIds = rows.map((row) => row.id);
    const translationRows = await this.repository.listTranslationsForContentIds(contentIds);
    const translationsByContentId = groupTranslationsByContentId(translationRows);

    const items = rows.map((row) => mapItemRow(row, translationsByContentId.get(row.id) ?? []));

    return buildCursorPage({
      items,
      limit,
      toCursorPayload: (item) => ({ updatedAt: item.updatedAt, id: item.id }),
    });
  }

  async getAuthoringDetail(userId: string, contentId: string): Promise<ContentAuthoringDetail> {
    const row = await this.loadOwnedItem(contentId, userId);
    const translations = await this.repository.listTranslations(contentId);
    return mapAuthoringDetailRow(row, translations);
  }

  async patchContent(
    userId: string,
    contentId: string,
    body: PatchContentRequest,
  ): Promise<ContentAuthoringItem> {
    const row = await this.loadOwnedItem(contentId, userId);
    this.assertDraftEditable(row);

    if (body.videoUrl !== undefined && row.type !== 'video') {
      throwContentDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: [{ path: 'videoUrl', code: 'INVALID_FOR_TYPE' }],
      });
    }

    const patch: Parameters<ContentRepository['updateItem']>[1] = {};

    if (body.categoryId !== undefined) {
      patch.categoryId = body.categoryId;
    }
    if (body.accessLevel !== undefined) {
      patch.accessLevel = body.accessLevel;
    }
    if (body.coverMediaId !== undefined) {
      await this.validateCoverMedia(body.coverMediaId, userId);
      patch.coverMediaId = body.coverMediaId;
    }
    if (body.videoUrl !== undefined) {
      const parsed = parseVideoUrl(body.videoUrl);
      patch.videoProvider = parsed.provider;
      patch.videoUrl = body.videoUrl;
      patch.videoId = parsed.videoId;
    }

    const updated =
      Object.keys(patch).length > 0 ? await this.repository.updateItem(contentId, patch) : row;
    const translations = await this.repository.listTranslations(contentId);
    return mapItemRow(updated, translations);
  }

  private async validateCoverMedia(coverMediaId: string, userId: string): Promise<void> {
    const asset = await this.mediaRepository.findAssetById(coverMediaId);
    if (asset === undefined) {
      throwContentDomainError(ErrorCode.NOT_FOUND);
    }
    if (asset.ownerId !== userId) {
      throwContentDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: [{ path: 'coverMediaId', code: 'INVALID_MEDIA' }],
      });
    }
    if (asset.status !== 'ready') {
      throwContentDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: [{ path: 'coverMediaId', code: 'MEDIA_NOT_READY' }],
      });
    }
  }

  async upsertTranslation(
    userId: string,
    contentId: string,
    locale: LocaleCode,
    body: UpsertTranslationRequest,
  ): Promise<ContentAuthoringItem> {
    const row = await this.loadOwnedItem(contentId, userId);
    this.assertDraftEditable(row);

    const processed = processRichText(body.bodyJson);
    const slug = body.slug ?? generateSlug(body.title);

    if (await this.repository.slugTakenByOtherContent(locale, slug, contentId)) {
      throwContentDomainError(ErrorCode.SLUG_TAKEN);
    }

    try {
      await this.repository.upsertTranslation({
        contentId,
        locale,
        title: body.title,
        slug,
        summary: body.summary ?? null,
        bodyJson: processed.bodyJson,
        bodyHtml: processed.bodyHtml,
        bodyText: processed.bodyText,
      });
    } catch (error) {
      if (this.repository.isUniqueViolation(error)) {
        throwContentDomainError(ErrorCode.SLUG_TAKEN);
      }
      throw error;
    }

    if (locale === row.originalLocale) {
      await this.repository.updateItem(contentId, {
        readingTimeMinutes: computeReadingTimeMinutes(processed.bodyText),
      });
    }

    const updated = await this.repository.findItemById(contentId);
    if (updated === undefined) {
      throwContentDomainError(ErrorCode.NOT_FOUND);
    }
    const translations = await this.repository.listTranslations(contentId);
    return mapItemRow(updated, translations);
  }

  async deleteTranslation(
    userId: string,
    contentId: string,
    locale: LocaleCode,
  ): Promise<ContentAuthoringItem> {
    const row = await this.loadOwnedItem(contentId, userId);
    this.assertDraftEditable(row);

    if (locale === row.originalLocale) {
      throwContentDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: [{ path: 'locale', code: 'ORIGINAL_LOCALE_REQUIRED' }],
      });
    }

    await this.repository.deleteTranslation(contentId, locale);
    const translations = await this.repository.listTranslations(contentId);
    return mapItemRow(row, translations);
  }

  async submit(userId: string, contentId: string): Promise<ContentAuthoringItem> {
    const row = await this.loadOwnedItem(contentId, userId);
    if (row.status !== 'draft') {
      throwContentDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: [{ path: 'status', code: 'INVALID_TRANSITION' }],
      });
    }

    const originalTranslation = await this.repository.findTranslation(
      contentId,
      row.originalLocale,
    );
    if (originalTranslation === undefined) {
      throwContentDomainError(ErrorCode.MISSING_TRANSLATION);
    }

    const translations = await this.repository.listTranslations(contentId);

    const snapshot = {
      item: row,
      translations,
    };

    const updated = await this.repository.submitForReview({
      contentId,
      snapshot,
      createdBy: userId,
    });
    return mapItemRow(updated, translations);
  }

  async publish(_moderatorUserId: string, contentId: string): Promise<ContentAuthoringItem> {
    const row = await this.repository.findItemById(contentId);
    if (row === undefined) {
      throwContentDomainError(ErrorCode.NOT_FOUND);
    }

    if (row.status !== 'in_review') {
      throwContentDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: [{ path: 'status', code: 'INVALID_TRANSITION' }],
      });
    }

    const originalTranslation = await this.repository.findTranslation(
      contentId,
      row.originalLocale,
    );
    if (originalTranslation === undefined) {
      throwContentDomainError(ErrorCode.MISSING_TRANSLATION);
    }

    const publishedAt = new Date();
    const updated = await this.repository.updateItem(contentId, {
      status: 'published',
      publishedAt,
    });
    const translations = await this.repository.listTranslations(contentId);
    return mapItemRow(updated, translations);
  }

  async archive(userId: string, contentId: string): Promise<ContentAuthoringItem> {
    const row = await this.loadOwnedItem(contentId, userId);
    if (row.status === 'archived') {
      throwContentDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: [{ path: 'status', code: 'ALREADY_ARCHIVED' }],
      });
    }

    const updated = await this.repository.updateItem(contentId, { status: 'archived' });
    const translations = await this.repository.listTranslations(contentId);
    return mapItemRow(updated, translations);
  }

  async softDelete(userId: string, contentId: string): Promise<void> {
    await this.loadOwnedItem(contentId, userId);
    await this.repository.updateItem(contentId, { deletedAt: new Date() });
  }
}
