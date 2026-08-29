import { Inject, Injectable, Logger } from '@nestjs/common';

import {
  ErrorCode,
  MODERATION_TARGET_TYPES,
  moderationQueueItemSchema,
  moderationQueueResponseSchema,
  moderationReviewSchema,
  type ModerationDecision,
  type ModerationQueueQuery,
  type ModerationQueueResponse,
  type ModerationReview,
  type ModerationTargetType,
} from '@knowhub/contracts';

import type { DbExecutor } from '../audit/audit.repository';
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

@Injectable()
export class ModerationService {
  private readonly logger = new Logger(ModerationService.name);

  constructor(
    private readonly repository: ModerationRepository,
    private readonly contentService: ContentService,
    private readonly libraryRepository: LibraryRepository,
    private readonly assessmentService: AssessmentService,
    private readonly notifications: NotificationsProducer,
    @Inject(DRIZZLE) private readonly dbClient: DbClient,
  ) {}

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
