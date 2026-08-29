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
import {
  parseContentRevisionSnapshot,
  type ContentRevisionSnapshot,
  type ContentRevisionSnapshotItem,
  type ContentRevisionSnapshotTranslation,
} from './content-revision-snapshot';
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
   * `draft`, `rejected` and `published` are all editable — `03-ARCHITECTURE.md` § 2's
   * state diagram has `rejected --> draft: teacher edits` (a rejected item is not a dead
   * end) and `published --> in_review: teacher edits published item`. The two published
   * paths differ in WHERE the write lands, not whether it is allowed: `draft`/`rejected`
   * mutate `content_items`/`content_translations` directly (`reopenIfRejected` handles the
   * status transition back to `draft`); `published` never touches those live rows at all
   * — it stages into a `content_revisions` snapshot instead (`loadPublishedEditBaseline`/
   * `stagePublishedItemEdit` below), so the live item a reader sees stays untouched until
   * a moderator approves the revision. `in_review`/`archived` remain not editable.
   */
  private assertEditable(row: ContentItemRow): void {
    if (row.status !== 'draft' && row.status !== 'rejected' && row.status !== 'published') {
      throwContentDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: [{ path: 'status', code: 'NOT_EDITABLE' }],
      });
    }
  }

  /**
   * The pending published-edit revision's working snapshot, or a freshly-built one seeded
   * from the LIVE row/translations when nothing is staged yet (first edit since the item
   * was last decided) — `ContentRepository#findPendingRevision`'s JSDoc.
   */
  private async loadPublishedEditBaseline(
    row: ContentItemRow,
  ): Promise<{ pendingId: string | undefined; snapshot: ContentRevisionSnapshot }> {
    const pending = await this.repository.findPendingRevision(row.id);
    if (pending !== undefined) {
      return { pendingId: pending.id, snapshot: parseContentRevisionSnapshot(pending.snapshot) };
    }
    const liveTranslations = await this.repository.listTranslations(row.id);
    return {
      pendingId: undefined,
      snapshot: {
        item: {
          categoryId: row.categoryId,
          coverMediaId: row.coverMediaId,
          videoProvider: row.videoProvider,
          videoUrl: row.videoUrl,
          videoId: row.videoId,
          accessLevel: row.accessLevel as ContentRevisionSnapshotItem['accessLevel'],
          readingTimeMinutes: row.readingTimeMinutes,
        },
        translations: liveTranslations.map((tr) => ({
          locale: tr.locale,
          title: tr.title,
          slug: tr.slug,
          summary: tr.summary,
          bodyJson: tr.bodyJson,
          bodyHtml: tr.bodyHtml,
          bodyText: tr.bodyText,
        })),
      },
    };
  }

  /**
   * Stages a published-edit mutation into the pending revision, retrying ONCE against a
   * concurrent moderator decision (CRITICAL fix, 2026-08-30).
   * `ContentRepository#upsertPendingRevisionSnapshot`'s update-in-place branch is gated
   * `WHERE id = … AND status = 'in_review'`, so it returns `undefined` when the revision
   * `buildSnapshot` merged against was claimed and decided
   * (`ContentRepository#claimPendingRevision`) between this call's own read and its write
   * — without that gate, the update would silently land on the now-decided row,
   * overwriting the historical record of what was approved/rejected, while the edit
   * itself never reached the queue (every reader filters `status = 'in_review'`).
   *
   * On a lost race this re-reads the LIVE item (`baseline.pendingId` from before is stale)
   * and re-runs the whole staging flow from a fresh baseline: `loadPublishedEditBaseline`
   * finds no pending revision any more (it was just decided) and seeds from the
   * now-current live row/translations instead, so `buildSnapshot` re-applies the caller's
   * edit on top of what the moderator actually decided — landing in a brand-new `in_review`
   * revision (the insert branch, not the gated update branch, so it cannot lose this same
   * race again). A second lost race surfaces as `409 ALREADY_DECIDED` rather than retrying
   * forever — this mirrors the SAME code used for a first-submission decide race
   * (`publish`/`reject`'s own `ALREADY_DECIDED` below), reused here because the underlying
   * fact is identical: the target this call was working against was already decided.
   */
  private async stageRevisionEdit(
    row: ContentItemRow,
    userId: string,
    buildSnapshot: (baseline: ContentRevisionSnapshot) => ContentRevisionSnapshot,
  ): Promise<void> {
    const baseline = await this.loadPublishedEditBaseline(row);
    const result = await this.repository.upsertPendingRevisionSnapshot({
      contentId: row.id,
      existingRevisionId: baseline.pendingId,
      snapshot: buildSnapshot(baseline.snapshot),
      createdBy: userId,
    });
    if (result !== undefined) {
      return;
    }

    const freshRow = await this.repository.findItemById(row.id);
    if (freshRow === undefined) {
      throwContentDomainError(ErrorCode.NOT_FOUND);
    }
    const retryBaseline = await this.loadPublishedEditBaseline(freshRow);
    const retryResult = await this.repository.upsertPendingRevisionSnapshot({
      contentId: row.id,
      existingRevisionId: retryBaseline.pendingId,
      snapshot: buildSnapshot(retryBaseline.snapshot),
      createdBy: userId,
    });
    if (retryResult === undefined) {
      throwContentDomainError(ErrorCode.ALREADY_DECIDED);
    }
  }

  /** Merges an item-level patch into the pending published-edit revision's snapshot. */
  private async stagePublishedItemEdit(
    row: ContentItemRow,
    userId: string,
    itemPatch: Partial<ContentRevisionSnapshotItem>,
  ): Promise<void> {
    await this.stageRevisionEdit(row, userId, (snapshot) => ({
      item: { ...snapshot.item, ...itemPatch },
      translations: snapshot.translations,
    }));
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

    const itemPatch: Partial<ContentRevisionSnapshotItem> = {};
    if (body.categoryId !== undefined) {
      itemPatch.categoryId = body.categoryId;
    }
    if (body.accessLevel !== undefined) {
      itemPatch.accessLevel = body.accessLevel;
    }
    if (body.coverMediaId !== undefined) {
      await this.validateCoverMedia(body.coverMediaId, userId);
      itemPatch.coverMediaId = body.coverMediaId;
    }
    if (body.videoUrl !== undefined) {
      const parsed = parseVideoUrl(body.videoUrl);
      itemPatch.videoProvider = parsed.provider;
      itemPatch.videoUrl = body.videoUrl;
      itemPatch.videoId = parsed.videoId;
    }

    // `published` never touches `content_items` directly — the patch is staged into the
    // pending revision instead (`assertEditable`'s JSDoc above), and the response reflects
    // the untouched LIVE row, truthfully: nothing on it changed.
    if (row.status === 'published') {
      if (Object.keys(itemPatch).length > 0) {
        await this.stagePublishedItemEdit(row, userId, itemPatch);
      }
      const translations = await this.repository.listTranslations(contentId);
      return mapItemRow(row, translations);
    }

    const patch: Parameters<ContentRepository['updateItem']>[1] = { ...itemPatch };
    if (row.status === 'rejected') {
      patch.status = 'draft';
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

    // `published` stages into the pending revision instead of `content_translations` —
    // see `assertEditable`'s JSDoc. The response reflects the untouched LIVE translations.
    if (row.status === 'published') {
      const newTranslation: ContentRevisionSnapshotTranslation = {
        locale,
        title: body.title,
        slug,
        summary: body.summary ?? null,
        bodyJson: processed.bodyJson,
        bodyHtml: processed.bodyHtml,
        bodyText: processed.bodyText,
      };
      await this.stageRevisionEdit(row, userId, (snapshot) => {
        const translations = snapshot.translations
          .filter((tr) => tr.locale !== locale)
          .concat([newTranslation]);
        const item =
          locale === row.originalLocale
            ? {
                ...snapshot.item,
                readingTimeMinutes: computeReadingTimeMinutes(processed.bodyText),
              }
            : snapshot.item;
        return { item, translations };
      });
      const liveTranslations = await this.repository.listTranslations(contentId);
      return mapItemRow(row, liveTranslations);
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

    // `published` stages the removal into the pending revision — see `assertEditable`'s
    // JSDoc. The response reflects the untouched LIVE translations (still present).
    if (row.status === 'published') {
      await this.stageRevisionEdit(row, userId, (snapshot) => ({
        item: snapshot.item,
        translations: snapshot.translations.filter((tr) => tr.locale !== locale),
      }));
      const liveTranslations = await this.repository.listTranslations(contentId);
      return mapItemRow(row, liveTranslations);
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
   *
   * A second branch handles the PUBLISHED-EDIT case (`03-ARCHITECTURE.md` § 2): when
   * `row.status` is already `published`, this is not a first-time submission at all — it
   * is a moderator approving a pending revision of already-live content
   * (`ModerationRepository#loadTargetMeta`'s content branch reports a virtual `in_review`
   * to `decide()`'s gate for exactly this case). `ContentRepository#claimPendingRevision`
   * is the real atomic gate there (content_items.status never leaves `published`, so there
   * is no target-table `UPDATE` to race), and `applyRevisionSnapshot` does the swap.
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

    if (row.status === 'published') {
      return this.approvePublishedEditRevision(contentId, executor);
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
    // Best-effort revision bookkeeping (item 3, `04-DATA-MODEL.md`'s `content_revisions
    // .status` column) — `publishItem`'s gate above is the real one for this path; a
    // missing revision here (should not happen — `submitForReview` always creates one in
    // the same transaction as the `in_review` transition) is not a reason to fail an
    // otherwise-successful publish.
    await this.repository.claimPendingRevision(contentId, 'published', executor);
    const translations = await this.repository.listTranslations(contentId, executor);
    return mapItemRow(updated, translations);
  }

  /**
   * Swap-on-approve for a published-edit revision — claims the pending revision
   * atomically (the real gate for this path, see `publish`'s JSDoc above), then applies
   * its snapshot to the live tables. `SLUG_TAKEN` if the swap's translation upsert hits
   * the `UNIQUE(locale, slug)` constraint (another content item claimed the slug in the
   * meantime) — that aborts the whole caller transaction, same as any other error thrown
   * inside `ModerationService#decide()`'s transaction callback.
   */
  private async approvePublishedEditRevision(
    contentId: string,
    executor?: DbExecutor,
  ): Promise<ContentAuthoringItem> {
    const claimed = await this.repository.claimPendingRevision(contentId, 'published', executor);
    if (claimed === undefined) {
      throwContentDomainError(ErrorCode.ALREADY_DECIDED);
    }
    const snapshot = parseContentRevisionSnapshot(claimed.snapshot);

    try {
      const updated = await this.repository.applyRevisionSnapshot(contentId, snapshot, executor);
      const translations = await this.repository.listTranslations(contentId, executor);
      return mapItemRow(updated, translations);
    } catch (error) {
      if (this.repository.isUniqueViolation(error)) {
        throwContentDomainError(ErrorCode.SLUG_TAKEN);
      }
      throw error;
    }
  }

  /**
   * `in_review` → `rejected` — the moderation module's reject/changes_requested decision
   * (`backend/src/moderation`) calls this directly rather than duplicating the
   * transition; no controller route exists for it on `/content` (docs/05-API.md § Moderation
   * only names `POST /moderation/{targetType}/{id}/reject`). Same `executor`/MAJOR-2
   * notes as `publish` above.
   *
   * PUBLISHED-EDIT branch (`03-ARCHITECTURE.md` § 2): rejecting a pending revision of
   * already-live content leaves `content_items`/`content_translations` completely
   * untouched (they were never written by the edit in the first place — see
   * `assertEditable`'s JSDoc) and only marks the revision `rejected`.
   * `claimPendingRevision` IS the gate here (no target-table `UPDATE` exists to race for
   * this path), so — unlike the best-effort call in `publish` above — a missing revision
   * is `ALREADY_DECIDED`, not silently ignored.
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

    if (row.status === 'published') {
      const claimed = await this.repository.claimPendingRevision(contentId, 'rejected', executor);
      if (claimed === undefined) {
        throwContentDomainError(ErrorCode.ALREADY_DECIDED);
      }
      const translations = await this.repository.listTranslations(contentId, executor);
      return mapItemRow(row, translations);
    }

    const updated = await this.repository.rejectItem(contentId, executor);
    if (updated === undefined) {
      throwContentDomainError(ErrorCode.ALREADY_DECIDED);
    }
    // Best-effort revision bookkeeping — see the matching comment in `publish` above.
    await this.repository.claimPendingRevision(contentId, 'rejected', executor);
    const translations = await this.repository.listTranslations(contentId, executor);
    return mapItemRow(updated, translations);
  }

  /**
   * `undefined` from `archiveItem` means its atomic `NOT EXISTS` gate refused the archive
   * because an `in_review` published-edit revision is still pending a decision (MAJOR-2
   * fix, owner ruling 2026-08-30 — `05-API.md` § Content — authoring). Mapped to `409
   * REVISION_PENDING`, not silently treated like `ALREADY_ARCHIVED` above: the item is not
   * archived at all here, the archive itself was refused.
   */
  async archive(userId: string, contentId: string): Promise<ContentAuthoringItem> {
    const row = await this.loadOwnedItem(contentId, userId);
    if (row.status === 'archived') {
      throwContentDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: [{ path: 'status', code: 'ALREADY_ARCHIVED' }],
      });
    }

    const updated = await this.repository.archiveItem(contentId);
    if (updated === undefined) {
      throwContentDomainError(ErrorCode.REVISION_PENDING);
    }
    const translations = await this.repository.listTranslations(contentId);
    return mapItemRow(updated, translations);
  }

  async softDelete(userId: string, contentId: string): Promise<void> {
    await this.loadOwnedItem(contentId, userId);
    await this.repository.softDeleteItem(contentId, new Date());
  }
}
