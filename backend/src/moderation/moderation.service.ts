import { Inject, Injectable, Logger } from '@nestjs/common';

import {
  contentDiffResponseSchema,
  ErrorCode,
  MODERATION_TARGET_TYPES,
  moderationQueueItemSchema,
  moderationQueueResponseSchema,
  moderationReviewSchema,
  type ContentDiffPayload,
  type ContentDiffResponse,
  type ModerationDecision,
  type ModerationQueueQuery,
  type ModerationQueueResponse,
  type ModerationReview,
  type ModerationTargetType,
} from '@knowhub/contracts';

import type { DbExecutor } from '../audit/audit.repository';
import {
  parseContentRevisionSnapshot,
  type ContentRevisionSnapshotItem,
  type ContentRevisionSnapshotTranslation,
} from '../content/content-revision-snapshot';
import { ContentRepository, type ContentItemRow } from '../content/content.repository';
import { ContentService } from '../content/content.service';
import type { DbClient } from '../db/client';
import { DRIZZLE } from '../db/db.constants';
import {
  buildCursorPage,
  clampCursorLimit,
  decodeCursor,
  InvalidCursorError,
} from '../http/cursor-pagination';
import { LibraryRepository } from '../library/library.repository';
import { AssessmentService } from '../assessment/assessment.service';
import { NotificationsProducer } from '../notifications/notifications-producer.service';
import { throwModerationDomainError } from './moderation-domain.error';
import {
  ModerationRepository,
  type ModerationCandidate,
  type ModerationCursor,
} from './moderation.repository';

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

@Injectable()
export class ModerationService {
  private readonly logger = new Logger(ModerationService.name);

  constructor(
    private readonly repository: ModerationRepository,
    private readonly contentService: ContentService,
    private readonly contentRepository: ContentRepository,
    private readonly libraryRepository: LibraryRepository,
    private readonly assessmentService: AssessmentService,
    private readonly notifications: NotificationsProducer,
    @Inject(DRIZZLE) private readonly dbClient: DbClient,
  ) {}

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

    const data = page.data.map((item) =>
      moderationQueueItemSchema.parse({
        targetType: item.targetType,
        targetId: item.targetId,
        title: item.title,
        locale: item.locale,
        authorId: item.authorId,
        submittedAt: item.submittedAt.toISOString(),
        revisionNo: revisionNos.get(`${item.targetType}:${item.targetId}`) ?? null,
      }),
    );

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
