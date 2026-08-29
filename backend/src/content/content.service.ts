import { Injectable } from '@nestjs/common';

import {
  ErrorCode,
  type CreateContentRequest,
  type LocaleCode,
  type PatchContentRequest,
  type UpsertTranslationRequest,
} from '@knowhub/contracts';

import type { DbExecutor } from '../audit/audit.repository';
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
  type LatestContentReviewRow,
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
  latestReview: LatestContentReviewRow | undefined,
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
    latestReview:
      latestReview === undefined
        ? null
        : {
            decision: latestReview.decision as NonNullable<
              ContentAuthoringDetail['latestReview']
            >['decision'],
            reason: latestReview.reason,
            createdAt: latestReview.createdAt.toISOString(),
          },
  };
}

@Injectable()
export class ContentService {
  constructor(
    private readonly repository: ContentRepository,
    private readonly mediaRepository: MediaRepository,
  ) {}

  /**
   * `draft` and `rejected` are both editable — `03-ARCHITECTURE.md` § 2's state diagram
   * has `rejected --> draft: teacher edits`, so a rejected item is not a dead end. The
   * transition back to `draft` itself happens in the caller (`reopenIfRejected`), not
   * here — this only gate-keeps which statuses may be mutated at all.
   */
  private assertEditable(row: ContentItemRow): void {
    if (row.status !== 'draft' && row.status !== 'rejected') {
      throwContentDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: [{ path: 'status', code: 'NOT_EDITABLE' }],
      });
    }
  }

  /**
   * Moves a `rejected` item back to `draft` as part of a teacher's edit, per the state
   * diagram cited above. A no-op for anything already `draft`. Called by every mutating
   * authoring action (`patchContent`, `upsertTranslation`, `deleteTranslation`) — the
   * diagram does not name a single specific action as "the" edit that reopens it, so all
   * of them do.
   */
  private async reopenIfRejected(row: ContentItemRow): Promise<ContentItemRow> {
    if (row.status !== 'rejected') {
      return row;
    }
    return this.repository.updateItem(row.id, { status: 'draft' });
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
    const latestReview = await this.repository.findLatestReview(contentId);
    return mapAuthoringDetailRow(row, translations, latestReview);
  }

  async patchContent(
    userId: string,
    contentId: string,
    body: PatchContentRequest,
  ): Promise<ContentAuthoringItem> {
    const row = await this.loadOwnedItem(contentId, userId);
    this.assertEditable(row);

    if (body.videoUrl !== undefined && row.type !== 'video') {
      throwContentDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: [{ path: 'videoUrl', code: 'INVALID_FOR_TYPE' }],
      });
    }

    const patch: Parameters<ContentRepository['updateItem']>[1] = {};

    if (row.status === 'rejected') {
      patch.status = 'draft';
    }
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
    this.assertEditable(row);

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

    // Reopen only after the write above actually succeeded — a `SLUG_TAKEN` failure (or
    // the unique-violation race caught above) must leave `rejected` intact, matching
    // `patchContent`/`deleteTranslation`'s placement. Moved after the validation/write on
    // 2026-08-29 (was previously called eagerly, before either could fail).
    await this.reopenIfRejected(row);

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
    this.assertEditable(row);

    if (locale === row.originalLocale) {
      throwContentDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: [{ path: 'locale', code: 'ORIGINAL_LOCALE_REQUIRED' }],
      });
    }

    // Reopen only after the delete below — `deleteTranslation` has no failure mode past
    // the validation above, but placing it here keeps the same write-then-reopen order as
    // `patchContent`/`upsertTranslation` (see the latter's comment), rather than being the
    // one action that reopens eagerly beforehand.
    await this.repository.deleteTranslation(contentId, locale);
    const reopened = await this.reopenIfRejected(row);
    const translations = await this.repository.listTranslations(contentId);
    return mapItemRow(reopened, translations);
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

  /**
   * `in_review` → `published`. Called both directly (`POST /content/{id}/publish`, no
   * `executor` — opens its own transaction) and by `ModerationService#decide()` (which
   * passes its own open transaction, so this join the same atomic unit as the
   * `moderation_reviews` insert — owner ruling, 2026-08-29, "decide() owns ONE
   * transaction"). MAJOR-2 fix: no separate `status !== 'in_review'` pre-check any more
   * — it gave the race loser two different outcomes (`400 INVALID_TRANSITION` here vs
   * `409 ALREADY_DECIDED` from the atomic gate) depending on timing. `publishItem`'s
   * `WHERE status = 'in_review'` is the only gate now: wrong status and a lost concurrent
   * decision both land on the same `409 ALREADY_DECIDED` here — a missing item is still
   * its own, earlier `404 NOT_FOUND` from `findItemById` above, not folded into this gate.
   */
  async publish(
    _moderatorUserId: string,
    contentId: string,
    executor?: DbExecutor,
  ): Promise<ContentAuthoringItem> {
    const row = await this.repository.findItemById(contentId, executor);
    if (row === undefined) {
      throwContentDomainError(ErrorCode.NOT_FOUND);
    }

    const originalTranslation = await this.repository.findTranslation(
      contentId,
      row.originalLocale,
      executor,
    );
    if (originalTranslation === undefined) {
      throwContentDomainError(ErrorCode.MISSING_TRANSLATION);
    }

    const publishedAt = new Date();
    const updated = await this.repository.publishItem(contentId, publishedAt, executor);
    if (updated === undefined) {
      throwContentDomainError(ErrorCode.ALREADY_DECIDED);
    }
    const translations = await this.repository.listTranslations(contentId, executor);
    return mapItemRow(updated, translations);
  }

  /**
   * `in_review` → `rejected` — the moderation module's reject/changes_requested decision
   * (`backend/src/moderation`) calls this directly rather than duplicating the
   * transition; no controller route exists for it on `/content` (docs/05-API.md § Moderation
   * only names `POST /moderation/{targetType}/{id}/reject`). Same `executor`/MAJOR-2
   * notes as `publish` above.
   */
  async reject(
    _moderatorUserId: string,
    contentId: string,
    executor?: DbExecutor,
  ): Promise<ContentAuthoringItem> {
    const row = await this.repository.findItemById(contentId, executor);
    if (row === undefined) {
      throwContentDomainError(ErrorCode.NOT_FOUND);
    }

    const updated = await this.repository.rejectItem(contentId, executor);
    if (updated === undefined) {
      throwContentDomainError(ErrorCode.ALREADY_DECIDED);
    }
    const translations = await this.repository.listTranslations(contentId, executor);
    return mapItemRow(updated, translations);
  }

  async archive(userId: string, contentId: string): Promise<ContentAuthoringItem> {
    const row = await this.loadOwnedItem(contentId, userId);
    if (row.status === 'archived') {
      throwContentDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: [{ path: 'status', code: 'ALREADY_ARCHIVED' }],
      });
    }

    const updated = await this.repository.archiveItem(contentId);
    const translations = await this.repository.listTranslations(contentId);
    return mapItemRow(updated, translations);
  }

  async softDelete(userId: string, contentId: string): Promise<void> {
    await this.loadOwnedItem(contentId, userId);
    await this.repository.softDeleteItem(contentId, new Date());
  }
}
