import { Inject, Injectable, Logger } from '@nestjs/common';

import {
  contentDiffResponseSchema,
  contentMineDetailResponseSchema,
  ErrorCode,
  MODERATION_TARGET_TYPES,
  moderationDetailItemSchema,
  moderationQueueItemSchema,
  moderationQueueResponseSchema,
  moderationReviewSchema,
  type ContentAuthoringDetailResponse,
  type ContentDiffPayload,
  type ContentDiffResponse,
  type LocaleCode,
  type ModerationDecision,
  type ModerationDetailItem,
  type ModerationQueueQuery,
  type ModerationQueueResponse,
  type ModerationReview,
  type ModerationTargetType,
  type PathItem,
  type PersonSummary,
} from '@knowhub/contracts';

import type { DbExecutor } from '../audit/audit.repository';
import {
  parseContentRevisionSnapshot,
  type ContentRevisionSnapshotItem,
  type ContentRevisionSnapshotTranslation,
} from '../content/content-revision-snapshot';
import { ContentMediaService } from '../content/content-media.service';
import {
  ContentRepository,
  type ContentItemRow,
  type ContentTranslationRow,
  type LatestContentReviewRow,
} from '../content/content.repository';
import { ContentService } from '../content/content.service';
import type { DbClient } from '../db/client';
import { DRIZZLE } from '../db/db.constants';
import {
  buildCursorPage,
  clampCursorLimit,
  decodeCursor,
  InvalidCursorError,
} from '../http/cursor-pagination';
import { resolveLibraryTranslation } from '../library/library-locale';
import { LibraryRepository } from '../library/library.repository';
import { resolvePathTranslation } from '../paths/paths-locale';
import { PathsRepository } from '../paths/paths.repository';
import { AssessmentModerationReadService } from '../assessment/assessment-moderation-read.service';
import { AssessmentService } from '../assessment/assessment.service';
import { NotificationsProducer } from '../notifications/notifications-producer.service';
import { throwModerationDomainError } from './moderation-domain.error';
import {
  ModerationRepository,
  type ModerationCandidate,
  type ModerationCursor,
} from './moderation.repository';

/**
 * `library_item`/`path` variant item shapes — `.extend({ status })` on
 * `moderationDetailItemSchema` (moderation-only, owner ruling 2026-08-30; the underlying
 * `libraryDetailResponseSchema`/`pathDetailResponseSchema` stay unchanged). Derived from
 * the union itself, not redeclared, so a future field addition to either schema cannot
 * silently drift out of sync with what `getLibraryDetail`/`getPathDetail` below build.
 */
type ModerationLibraryItemDetail = Extract<
  ModerationDetailItem,
  { targetType: 'library_item' }
>['item'];
type ModerationPathItemDetail = Extract<ModerationDetailItem, { targetType: 'path' }>['item'];

function mapReviewRow(row: {
  id: string;
  targetType: string;
  targetId: string;
  revisionNo: number | null;
  reviewerId: string;
  decision: string;
  reason: string | null;
  createdAt: Date;
}): ModerationReview {
  return moderationReviewSchema.parse({
    id: row.id,
    targetType: row.targetType,
    targetId: row.targetId,
    revisionNo: row.revisionNo,
    reviewerId: row.reviewerId,
    decision: row.decision,
    reason: row.reason,
    createdAt: row.createdAt.toISOString(),
  });
}

/** `content.*` notification types cover all four target types (`05-API.md` § Moderation). */
function notificationTypeFor(
  decision: ModerationDecision,
): 'content.approved' | 'content.rejected' | 'content.changes_requested' {
  if (decision === 'approved') {
    return 'content.approved';
  }
  return decision === 'changes_requested' ? 'content.changes_requested' : 'content.rejected';
}

/**
 * The `live` side of `GET /moderation/content/{id}/diff`'s editable fields, in the same
 * shape `content_revisions.snapshot` stores them — lets `buildContentDiffPayload` below
 * accept either source with no branching of its own.
 */
function liveItemFields(row: ContentItemRow): ContentRevisionSnapshotItem {
  return {
    categoryId: row.categoryId,
    coverMediaId: row.coverMediaId,
    videoProvider: row.videoProvider,
    videoUrl: row.videoUrl,
    videoId: row.videoId,
    // `content_items.access_level` also has `paid` in the DB enum; `AccessLevel`
    // (`ContentRevisionSnapshotItem`'s field type) deliberately excludes it — same cast
    // `ContentService`'s own `mapItemRow` uses, since monetisation is modelled, not
    // implemented (owner decision 2026-08-05).
    accessLevel: row.accessLevel as ContentRevisionSnapshotItem['accessLevel'],
    readingTimeMinutes: row.readingTimeMinutes,
  };
}

/**
 * Builds ONE side of the diff (`live` or `pending`) — called twice with different
 * `itemFields`/`translations` so the two payloads can never derive a shared field
 * differently by accident. `row` supplies exactly the fields neither a live PATCH nor a
 * staged revision ever changes (`id`/`type`/`status`/`authorId`/`videoDurationSeconds`/
 * `originalLocale`/`viewCount`/`publishedAt`/`createdAt`/`updatedAt` — see
 * `ContentRevisionSnapshotItem`'s own JSDoc for why those are absent from a snapshot).
 * `bodyHtml` is read straight off `translations`, never re-rendered (ADR-005): `live`
 * translations carry `content_translations.body_html`, `pending` translations carry the
 * value already stored in the `content_revisions.snapshot` at staging time.
 */
function buildContentDiffPayload(
  row: ContentItemRow,
  itemFields: ContentRevisionSnapshotItem,
  translations: ContentRevisionSnapshotTranslation[],
): ContentDiffPayload {
  return {
    id: row.id,
    type: row.type,
    status: row.status,
    categoryId: itemFields.categoryId,
    authorId: row.authorId,
    coverMediaId: itemFields.coverMediaId,
    videoProvider: itemFields.videoProvider,
    videoUrl: itemFields.videoUrl,
    videoId: itemFields.videoId,
    videoDurationSeconds: row.videoDurationSeconds,
    accessLevel: itemFields.accessLevel,
    originalLocale: row.originalLocale,
    readingTimeMinutes: itemFields.readingTimeMinutes,
    viewCount: row.viewCount,
    publishedAt: row.publishedAt === null ? null : row.publishedAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    translations: translations.map((tr) => ({
      locale: tr.locale,
      title: tr.title,
      slug: tr.slug,
      summary: tr.summary,
      bodyJson: tr.bodyJson as ContentDiffPayload['translations'][number]['bodyJson'],
      bodyHtml: tr.bodyHtml,
    })),
  };
}

/**
 * `GET /moderation/content/{id}` detail — the same fields `ContentService`'s own private
 * `mapAuthoringDetailRow` builds for `GET /content/mine/{id}` (`content.service.ts`),
 * duplicated here rather than called: that function is private, and this endpoint's
 * caller is a moderator, not the item's owner, so `ContentService#getAuthoringDetail`'s
 * `assertContentOwner` gate does not apply — same "compose our own payload from
 * repository reads" posture `buildContentDiffPayload` above already established for this
 * file. `gallery` is composed by the caller (`getContentDetail` below), mirroring
 * `ContentController#getAuthoringDetail`'s own controller-layer composition.
 */
function buildContentAuthoringDetail(
  row: ContentItemRow,
  translations: ContentTranslationRow[],
  latestReview: LatestContentReviewRow | undefined,
): ContentAuthoringDetailResponse {
  return {
    id: row.id,
    type: row.type,
    status: row.status,
    categoryId: row.categoryId,
    authorId: row.authorId,
    coverMediaId: row.coverMediaId,
    videoProvider: row.videoProvider,
    videoUrl: row.videoUrl as ContentAuthoringDetailResponse['videoUrl'],
    videoId: row.videoId,
    videoDurationSeconds: row.videoDurationSeconds,
    accessLevel: row.accessLevel as ContentAuthoringDetailResponse['accessLevel'],
    originalLocale: row.originalLocale,
    readingTimeMinutes: row.readingTimeMinutes,
    viewCount: row.viewCount,
    publishedAt: row.publishedAt === null ? null : row.publishedAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    translations: translations.map((tr) => ({
      locale: tr.locale,
      title: tr.title,
      slug: tr.slug,
      summary: tr.summary,
      bodyJson: tr.bodyJson as ContentAuthoringDetailResponse['translations'][number]['bodyJson'],
    })),
    latestReview:
      latestReview === undefined
        ? null
        : {
            decision: latestReview.decision as NonNullable<
              ContentAuthoringDetailResponse['latestReview']
            >['decision'],
            reason: latestReview.reason,
            createdAt: latestReview.createdAt.toISOString(),
          },
  };
}

@Injectable()
export class ModerationService {
  private readonly logger = new Logger(ModerationService.name);

  constructor(
    private readonly repository: ModerationRepository,
    private readonly contentService: ContentService,
    private readonly contentRepository: ContentRepository,
    private readonly contentMedia: ContentMediaService,
    private readonly libraryRepository: LibraryRepository,
    private readonly assessmentService: AssessmentService,
    private readonly assessmentModerationRead: AssessmentModerationReadService,
    private readonly pathsRepository: PathsRepository,
    private readonly notifications: NotificationsProducer,
    @Inject(DRIZZLE) private readonly dbClient: DbClient,
  ) {}

  /**
   * `personSummarySchema` for one user (`05-API.md` § Moderation "Person summaries", owner
   * finding 2026-09-13) — the single-id case of `ModerationRepository.findDisplayNames`,
   * used by each `getDetail` branch below (`getQueue` batches across a whole page instead).
   * Throws when the id has no `auth_user` row — see that method's own comment for why this
   * is unreachable in practice for any of the four target tables' owning-user columns.
   */
  private async loadAuthor(userId: string): Promise<PersonSummary> {
    const displayName = (await this.repository.findDisplayNames([userId])).get(userId);
    if (displayName === undefined) {
      throw new Error(`moderation_detail_author_missing userId=${userId}`);
    }
    return { id: userId, displayName };
  }

  /**
   * `GET /moderation/{targetType}/{id}` (`05-API.md` § Moderation, Phase 7 T4c, owner
   * ruling 2026-08-30). Plain reads throughout, same posture as `getContentDiff` below —
   * not part of `decide()`'s transaction. Every status is readable (no `in_review` gate),
   * `404 NOT_FOUND` on a missing or soft-deleted target — each branch's own repository
   * read already excludes soft-deleted rows the same way its module's other reads do.
   */
  async getDetail(
    targetType: ModerationTargetType,
    targetId: string,
  ): Promise<ModerationDetailItem> {
    switch (targetType) {
      case 'content':
        return this.getContentDetail(targetId);
      case 'test':
        return this.getTestDetail(targetId);
      case 'library_item':
        return this.getLibraryDetail(targetId);
      case 'path':
        return this.getPathDetail(targetId);
    }
  }

  private async getContentDetail(contentId: string): Promise<ModerationDetailItem> {
    const row = await this.contentRepository.findItemById(contentId);
    if (row === undefined) {
      throwModerationDomainError(ErrorCode.NOT_FOUND);
    }
    const translations = await this.contentRepository.listTranslations(contentId);
    const latestReview = await this.contentRepository.findLatestReview(contentId);
    const gallery = await this.contentMedia.hydrateGallery(contentId);
    const item = contentMineDetailResponseSchema.parse({
      ...buildContentAuthoringDetail(row, translations, latestReview),
      gallery,
    });
    const author = await this.loadAuthor(row.authorId);
    return moderationDetailItemSchema.parse({ targetType: 'content', item, author });
  }

  private async getTestDetail(testId: string): Promise<ModerationDetailItem> {
    const item = await this.assessmentModerationRead.getTestDetailForModeration(testId);
    if (item === undefined) {
      throwModerationDomainError(ErrorCode.NOT_FOUND);
    }
    const author = await this.loadAuthor(item.authorId);
    return moderationDetailItemSchema.parse({ targetType: 'test', item, author });
  }

  /**
   * `library_item`/`path` resolve one translation locale "as authored", not by
   * `Accept-Language` — the same rule `moderationQueueItemSchema`'s own JSDoc states for
   * queue rows ("a moderator reviews the content as authored, not as it would render for
   * an arbitrary reader"). `resolveLibraryTranslation`/`resolvePathTranslation` both
   * already implement a `uz → ru → en` fallback order for their SECOND argument
   * (`library`'s `content_locale` anchor, or `path`'s fixed order when there is no anchor
   * column at all) — passing `'uz'` as the REQUESTED locale here just enters that same
   * fallback chain at its first step, reproducing `ModerationRepository#pickTitle`'s
   * `preferred: null` behaviour for the queue's own title resolution.
   */
  private async getLibraryDetail(libraryItemId: string): Promise<ModerationDetailItem> {
    const row = await this.libraryRepository.findItemById(libraryItemId);
    if (row === undefined) {
      throwModerationDomainError(ErrorCode.NOT_FOUND);
    }
    const translations = await this.libraryRepository.listTranslations(libraryItemId);
    const resolved = resolveLibraryTranslation(translations, 'uz', row.contentLocale);
    if (resolved === undefined) {
      // Unreachable today — `library_items` gets at least one translation on create
      // (`LibraryService#createSubmission`'s own `MISSING_TRANSLATION` guard) — but this
      // 404 gives no trace of WHY if that invariant is ever violated later. Logged so the
      // dead end is at least visible if it ever fires.
      this.logger.warn(
        `moderation_library_detail_zero_translations libraryItemId=${libraryItemId}`,
      );
      throwModerationDomainError(ErrorCode.NOT_FOUND);
    }
    const item: ModerationLibraryItemDetail = {
      id: row.id,
      itemType: row.itemType,
      categoryId: row.categoryId,
      submittedBy: row.submittedBy,
      status: row.status,
      url: row.url,
      sourceName: row.sourceName,
      authorName: row.authorName,
      publishedYear: row.publishedYear,
      contentLocale: row.contentLocale,
      locale: resolved.locale,
      translationFallback: resolved.translationFallback,
      title: resolved.translation.title,
      description: resolved.translation.description,
      lastCheckedAt: row.lastCheckedAt === null ? null : row.lastCheckedAt.toISOString(),
      isReachable: row.isReachable,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
    const author = await this.loadAuthor(row.submittedBy);
    return moderationDetailItemSchema.parse({ targetType: 'library_item', item, author });
  }

  private async getPathDetail(pathId: string): Promise<ModerationDetailItem> {
    const row = await this.pathsRepository.findPathById(pathId);
    if (row === undefined) {
      throwModerationDomainError(ErrorCode.NOT_FOUND);
    }
    const translations = await this.pathsRepository.listTranslations(pathId);
    const resolved = resolvePathTranslation(translations, 'uz');
    if (resolved === undefined) {
      // Unreachable today — `learning_paths` gets at least one translation on create
      // (`createPathRequestSchema.translations.min(1)`) — but this 404 gives no trace of
      // WHY if that invariant is ever violated later. Logged so the dead end is at least
      // visible if it ever fires.
      this.logger.warn(`moderation_path_detail_zero_translations pathId=${pathId}`);
      throwModerationDomainError(ErrorCode.NOT_FOUND);
    }
    const items = await this.hydratePathItems(pathId);
    const item: ModerationPathItemDetail = {
      id: row.id,
      categoryId: row.categoryId,
      authorId: row.authorId,
      status: row.status,
      coverMediaId: row.coverMediaId,
      accessLevel: row.accessLevel as ModerationPathItemDetail['accessLevel'],
      locale: resolved.locale,
      translationFallback: resolved.translationFallback,
      title: resolved.translation.title,
      slug: resolved.translation.slug,
      description: resolved.translation.description,
      publishedAt: row.publishedAt === null ? null : row.publishedAt.toISOString(),
      createdAt: row.createdAt.toISOString(),
      items,
    };
    const author = await this.loadAuthor(row.authorId);
    return moderationDetailItemSchema.parse({ targetType: 'path', item, author });
  }

  /**
   * Duplicates `PathsService#hydrateItemRows` (private there) against the same
   * `PathsRepository` reads it uses — `listItems`/`listContentTitles`/`listTestTitles`.
   * `listContentTitles`/`listTestTitles` only resolve a title for a `published`,
   * non-soft-deleted target (that method's own doc comment: "fail closed" against an
   * unauthorized reader) — inherited as-is here, so a path item pointing at a still-draft
   * content/test renders with `title: ''` on this moderator read too, same as it would on
   * the public `GET /paths/{slug}` read this mirrors. Not this task's gap to close.
   */
  private async hydratePathItems(pathId: string): Promise<PathItem[]> {
    const rows = await this.pathsRepository.listItems(pathId);
    const contentIds = rows
      .filter((row) => row.itemType === 'content' && row.contentId !== null)
      .map((row) => row.contentId as string);
    const testIds = rows
      .filter((row) => row.itemType === 'test' && row.testId !== null)
      .map((row) => row.testId as string);

    const [contentTitles, testTitles] = await Promise.all([
      this.pathsRepository.listContentTitles(contentIds),
      this.pathsRepository.listTestTitles(testIds),
    ]);

    const titleByContentId = new Map<string, { locale: LocaleCode; title: string }[]>();
    for (const tr of contentTitles) {
      const list = titleByContentId.get(tr.id) ?? [];
      list.push({ locale: tr.locale, title: tr.title });
      titleByContentId.set(tr.id, list);
    }
    const titleByTestId = new Map<string, { locale: LocaleCode; title: string }[]>();
    for (const tr of testTitles) {
      const list = titleByTestId.get(tr.id) ?? [];
      list.push({ locale: tr.locale, title: tr.title });
      titleByTestId.set(tr.id, list);
    }

    return rows.map((row) => {
      const source =
        row.itemType === 'content' && row.contentId !== null
          ? (titleByContentId.get(row.contentId) ?? [])
          : row.testId !== null
            ? (titleByTestId.get(row.testId) ?? [])
            : [];
      const resolved = resolvePathTranslation(source, 'uz');
      return {
        id: row.id,
        sortOrder: row.sortOrder,
        itemType: row.itemType,
        contentId: row.contentId,
        testId: row.testId,
        isRequired: row.isRequired,
        title: resolved?.translation.title ?? '',
      };
    });
  }

  /**
   * `GET /moderation/content/{id}/diff` (`05-API.md` § Moderation, owner ruling
   * 2026-08-30). A plain read — NOT part of `decide()`'s transaction, ordinary pool reads
   * throughout, no `DbExecutor` threading. `404 NOT_FOUND` covers three cases, all using
   * the catalogue's existing entry rather than a new code: no such content item; the item
   * is not currently `published` — a first-submission `in_review` item has no PUBLISHED-
   * EDIT revision to diff against even though it has ITS OWN `content_revisions` row,
   * which this endpoint deliberately never surfaces (MINOR fix, 2026-08-30 Opus review
   * round 2, finding 10 — `05-API.md`'s own text already restricted this endpoint to the
   * published-edit case; the code did not enforce it) — or it is `published` but currently
   * has no pending `in_review` revision (nothing staged, or the pending revision was
   * already decided). See the doc section for why `REVISION_PENDING` does not fit any of
   * these (it names the opposite condition, a pending revision blocking a DIFFERENT
   * action).
   */
  async getContentDiff(contentId: string): Promise<ContentDiffResponse> {
    const row = await this.contentRepository.findItemById(contentId);
    if (row === undefined || row.status !== 'published') {
      throwModerationDomainError(ErrorCode.NOT_FOUND);
    }

    const pendingRevision = await this.contentRepository.findPendingRevision(contentId);
    if (pendingRevision === undefined) {
      throwModerationDomainError(ErrorCode.NOT_FOUND);
    }

    const liveTranslations = await this.contentRepository.listTranslations(contentId);
    // Deliberately uncaught: a `content_revisions.snapshot` this codebase itself wrote
    // failing to parse is an invariant violation (500), not a client-facing 4xx — same
    // posture as `ContentService`'s own callers of this function.
    const snapshot = parseContentRevisionSnapshot(pendingRevision.snapshot);

    const live = buildContentDiffPayload(row, liveItemFields(row), liveTranslations);
    const pending = buildContentDiffPayload(row, snapshot.item, snapshot.translations);

    return contentDiffResponseSchema.parse({ live, pending });
  }

  async getQueue(query: ModerationQueueQuery): Promise<ModerationQueueResponse> {
    const limit = clampCursorLimit(query.limit);

    let after: ModerationCursor | undefined;
    if (query.cursor !== undefined && query.cursor.trim().length > 0) {
      let payload: Record<string, unknown>;
      try {
        payload = decodeCursor(query.cursor);
      } catch (error) {
        if (error instanceof InvalidCursorError) {
          throwModerationDomainError(ErrorCode.VALIDATION_FAILED, {
            fields: [{ path: 'cursor', code: 'INVALID_CURSOR' }],
          });
        }
        throw error;
      }
      const updatedAtRaw = payload['updatedAt'];
      const idRaw = payload['id'];
      if (typeof updatedAtRaw !== 'string' || typeof idRaw !== 'string') {
        throwModerationDomainError(ErrorCode.VALIDATION_FAILED, {
          fields: [{ path: 'cursor', code: 'INVALID_CURSOR' }],
        });
      }
      const updatedAt = new Date(updatedAtRaw);
      if (Number.isNaN(updatedAt.getTime())) {
        throwModerationDomainError(ErrorCode.VALIDATION_FAILED, {
          fields: [{ path: 'cursor', code: 'INVALID_CURSOR' }],
        });
      }
      after = { updatedAt, id: idRaw };
    }

    const types: ModerationTargetType[] =
      query.targetType !== undefined ? [query.targetType] : [...MODERATION_TARGET_TYPES];

    const candidateLists = await Promise.all(
      types.map((targetType) => this.repository.fetchCandidates(targetType, limit + 1, after)),
    );
    const merged = candidateLists.flat();

    // Postgres-agreeing tie-break — see ModerationRepository.fetchCandidates' JSDoc: plain
    // string comparison, never `.localeCompare()`.
    merged.sort((a, b) => {
      const byTime = b.submittedAt.getTime() - a.submittedAt.getTime();
      if (byTime !== 0) {
        return byTime;
      }
      if (a.targetId === b.targetId) {
        return 0;
      }
      return a.targetId < b.targetId ? 1 : -1;
    });

    const page = buildCursorPage<ModerationCandidate>({
      items: merged,
      limit,
      toCursorPayload: (item) => ({
        updatedAt: item.submittedAt.toISOString(),
        id: item.targetId,
      }),
    });

    const revisionNos = await this.repository.findLatestReviewRevisionNos(
      page.data.map((item) => ({ targetType: item.targetType, targetId: item.targetId })),
    );
    // One batch lookup for the whole page, not one per row (`05-API.md` § Moderation
    // "Person summaries", owner finding 2026-09-13).
    const displayNames = await this.repository.findDisplayNames(
      page.data.map((item) => item.authorId),
    );

    const data = page.data.map((item) => {
      const displayName = displayNames.get(item.authorId);
      if (displayName === undefined) {
        throw new Error(`moderation_queue_author_missing authorId=${item.authorId}`);
      }
      return moderationQueueItemSchema.parse({
        targetType: item.targetType,
        targetId: item.targetId,
        title: item.title,
        locale: item.locale,
        authorId: item.authorId,
        author: { id: item.authorId, displayName },
        submittedAt: item.submittedAt.toISOString(),
        revisionNo: revisionNos.get(`${item.targetType}:${item.targetId}`) ?? null,
      });
    });

    return moderationQueueResponseSchema.parse({ data, meta: page.meta });
  }

  async approve(
    moderatorId: string,
    targetType: ModerationTargetType,
    targetId: string,
  ): Promise<ModerationReview> {
    return this.decide(moderatorId, targetType, targetId, 'approved', null);
  }

  async reject(
    moderatorId: string,
    targetType: ModerationTargetType,
    targetId: string,
    decision: Extract<ModerationDecision, 'rejected' | 'changes_requested'>,
    reason: string,
  ): Promise<ModerationReview> {
    return this.decide(moderatorId, targetType, targetId, decision, reason);
  }

  /**
   * `loadTargetMeta`'s `status !== 'in_review'` check above is a fast path only, not the
   * concurrency gate — two concurrent `decide()` calls can both read `in_review` here
   * before either has written anything (check-then-act). The real gate is the
   * target-table `UPDATE ... WHERE status = 'in_review'` each `applyApprove`/`applyReject`
   * branch runs (`ContentRepository.publishItem`/`rejectItem`,
   * `AssessmentRepository.publishTest`/`rejectTest`,
   * `LibraryRepository.transitionFromInReview`, `ModerationRepository.transitionPath`) —
   * whichever of the two calls' `UPDATE` commits first wins, and the loser's `UPDATE`
   * matches zero rows and surfaces as `ALREADY_DECIDED` from that layer.
   *
   * Owner ruling, 2026-08-29 — "decide() owns ONE transaction": the target UPDATE, the
   * `content` revision-number lookup and the `moderation_reviews` insert now run inside
   * one transaction this method opens, threading its `tx` down through `applyApprove`/
   * `applyReject` into each of the four target-transition seams as an optional
   * `DbExecutor` (default `this.dbClient.db` for a standalone call). A losing race — or
   * `insertReview` itself throwing, e.g. the `rejection_needs_reason` CHECK — rolls the
   * whole transaction back: no partial publish, no stray `moderation_reviews` row, no
   * orphaned `search_outbox` row. `applyApprove`/`applyReject` always throw (not merely
   * return) on a zero-row transition, so a losing race never reaches `insertReview`
   * either way — exactly one `moderation_reviews` row is ever written per decided target.
   * Notification stays outside the transaction, same best-effort posture as before — a
   * notification failure must never undo an already-committed decision.
   */
  private async decide(
    moderatorId: string,
    targetType: ModerationTargetType,
    targetId: string,
    decision: ModerationDecision,
    reason: string | null,
  ): Promise<ModerationReview> {
    const target = await this.repository.loadTargetMeta(targetType, targetId);
    if (target === undefined) {
      throwModerationDomainError(ErrorCode.NOT_FOUND);
    }
    // Self-moderation ban (`05-API.md` § Moderation, owner ruling 2026-08-30) — checked
    // here, before the status gate below (same "identity check before state check"
    // ordering the two `super_admin` revoke rules already use, `05-API.md` § Role
    // management), and OUTSIDE `decide()`'s transaction: `target.authorId` comes from
    // `content_items.author_id` / `tests.author_id` / `library_items.submitted_by` /
    // `learning_paths.author_id`, all four set once at row creation and never updated by
    // any write path (verified: no `.update(...)` on any of those four tables ever sets
    // that column) — so there is no concurrent-author race this pre-transaction read
    // could miss. Within `decide()` itself this precedes every decision-state write it
    // makes — the target-table transition, the `moderation_reviews` insert, the
    // notification — so no partial DECISION ever lands on a self-moderation attempt.
    // `decide()` never writes the audit row itself either way (decided or refused) — its
    // CALLER does, only on success (the `@Audited` decorator on the dedicated/alias
    // routes, or the explicit `audit.write()` call in `LibraryService#patchItem`/
    // `PathsService#patchPath`) — and that call site is never reached when this throws.
    //
    // Covers every caller that reaches `approve()`/`reject()` internally, not just the
    // four `/moderation/{targetType}/{id}/approve`\|`reject` routes: `POST
    // /content/{id}/publish`, `POST /tests/{id}/publish`, and the moderator-status branch
    // of `PATCH /library/{id}`/`PATCH /paths/{id}`. Those last two PATCH routes can
    // already have committed OTHER, non-status body fields (e.g. `sourceName`,
    // `categoryId`) BEFORE this call — `LibraryService#patchItem`/`PathsService
    // #patchPath` both run their own field/translation write first, unchanged by this
    // task (`05-API.md` § Moderation has the residual detail). So a self-moderating
    // moderator's field edit on their own `in_review` item still commits even though the
    // decision itself gets refused here — a pre-existing property of the moderator-PATCH
    // bypass, not something this check closes.
    if (target.authorId === moderatorId) {
      throwModerationDomainError(ErrorCode.SELF_MODERATION_FORBIDDEN);
    }
    if (target.status !== 'in_review') {
      throwModerationDomainError(ErrorCode.ALREADY_DECIDED);
    }

    const reviewRow = await this.dbClient.db.transaction(async (tx) => {
      if (decision === 'approved') {
        await this.applyApprove(targetType, targetId, moderatorId, tx);
      } else {
        await this.applyReject(targetType, targetId, moderatorId, tx);
      }

      const revisionNo =
        targetType === 'content'
          ? await this.repository.findLatestContentRevisionNo(targetId, tx)
          : null;

      return this.repository.insertReview(
        {
          targetType,
          targetId,
          revisionNo,
          reviewerId: moderatorId,
          decision,
          reason,
        },
        tx,
      );
    });

    // The decision already committed (the transaction above) — a notification failure
    // must never turn a committed decision into an error response, and a retry after
    // that would only hit `ALREADY_DECIDED`. Collect-never-throw, same posture as
    // `AttemptsPostGradingService`'s guarded steps.
    try {
      await this.notifications.create({
        userId: target.authorId,
        type: notificationTypeFor(decision),
        payload: { targetType, targetId },
      });
    } catch (error) {
      this.logger.error(
        `moderation_decide_notification_failed targetType=${targetType} targetId=${targetId} ` +
          `decision=${decision} error=${error instanceof Error ? error.message : String(error)}`,
      );
    }

    return mapReviewRow(reviewRow);
  }

  private async applyApprove(
    targetType: ModerationTargetType,
    targetId: string,
    moderatorId: string,
    executor: DbExecutor,
  ): Promise<void> {
    switch (targetType) {
      case 'content':
        await this.contentService.publish(moderatorId, targetId, executor);
        return;
      case 'test':
        await this.assessmentService.publishTest(moderatorId, targetId, executor);
        return;
      case 'library_item': {
        const row = await this.libraryRepository.transitionFromInReview(
          targetId,
          'published',
          executor,
        );
        if (row === undefined) {
          throwModerationDomainError(ErrorCode.ALREADY_DECIDED);
        }
        return;
      }
      case 'path': {
        const transitioned = await this.repository.transitionPath(targetId, 'published', executor);
        if (!transitioned) {
          throwModerationDomainError(ErrorCode.ALREADY_DECIDED);
        }
        return;
      }
    }
  }

  private async applyReject(
    targetType: ModerationTargetType,
    targetId: string,
    moderatorId: string,
    executor: DbExecutor,
  ): Promise<void> {
    switch (targetType) {
      case 'content':
        await this.contentService.reject(moderatorId, targetId, executor);
        return;
      case 'test':
        await this.assessmentService.rejectTest(moderatorId, targetId, executor);
        return;
      case 'library_item': {
        const row = await this.libraryRepository.transitionFromInReview(
          targetId,
          'rejected',
          executor,
        );
        if (row === undefined) {
          throwModerationDomainError(ErrorCode.ALREADY_DECIDED);
        }
        return;
      }
      case 'path': {
        const transitioned = await this.repository.transitionPath(targetId, 'rejected', executor);
        if (!transitioned) {
          throwModerationDomainError(ErrorCode.ALREADY_DECIDED);
        }
        return;
      }
    }
  }
}
