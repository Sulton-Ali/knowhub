import { Injectable } from '@nestjs/common';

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

import { ContentService } from '../content/content.service';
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
  constructor(
    private readonly repository: ModerationRepository,
    private readonly contentService: ContentService,
    private readonly libraryRepository: LibraryRepository,
    private readonly assessmentService: AssessmentService,
    private readonly notifications: NotificationsProducer,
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
        revisionNo: revisionNos.get(item.targetId) ?? null,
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

    if (decision === 'approved') {
      await this.applyApprove(targetType, targetId, moderatorId);
    } else {
      await this.applyReject(targetType, targetId, moderatorId);
    }

    const revisionNo =
      targetType === 'content' ? await this.repository.findLatestContentRevisionNo(targetId) : null;

    const reviewRow = await this.repository.insertReview({
      targetType,
      targetId,
      revisionNo,
      reviewerId: moderatorId,
      decision,
      reason,
    });

    await this.notifications.create({
      userId: target.authorId,
      type: notificationTypeFor(decision),
      payload: { targetType, targetId },
    });

    return mapReviewRow(reviewRow);
  }

  private async applyApprove(
    targetType: ModerationTargetType,
    targetId: string,
    moderatorId: string,
  ): Promise<void> {
    switch (targetType) {
      case 'content':
        await this.contentService.publish(moderatorId, targetId);
        return;
      case 'test':
        await this.assessmentService.publishTest(moderatorId, targetId);
        return;
      case 'library_item': {
        const row = await this.libraryRepository.findItemById(targetId);
        if (row === undefined) {
          throwModerationDomainError(ErrorCode.NOT_FOUND);
        }
        await this.libraryRepository.patchItemWithSearchOutbox(row, { status: 'published' }, []);
        return;
      }
      case 'path':
        await this.repository.transitionPath(targetId, 'published');
        return;
    }
  }

  private async applyReject(
    targetType: ModerationTargetType,
    targetId: string,
    moderatorId: string,
  ): Promise<void> {
    switch (targetType) {
      case 'content':
        await this.contentService.reject(moderatorId, targetId);
        return;
      case 'test':
        await this.assessmentService.rejectTest(moderatorId, targetId);
        return;
      case 'library_item': {
        const row = await this.libraryRepository.findItemById(targetId);
        if (row === undefined) {
          throwModerationDomainError(ErrorCode.NOT_FOUND);
        }
        await this.libraryRepository.patchItemWithSearchOutbox(row, { status: 'rejected' }, []);
        return;
      }
      case 'path':
        await this.repository.transitionPath(targetId, 'rejected');
        return;
    }
  }
}
