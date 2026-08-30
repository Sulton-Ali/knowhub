import { Inject, Injectable } from '@nestjs/common';
import {
  and,
  desc,
  eq,
  exists,
  ilike,
  inArray,
  isNull,
  lt,
  max,
  ne,
  not,
  or,
  sql,
} from 'drizzle-orm';

import type { AccessLevel, ContentStatus, ContentType, LocaleCode } from '@knowhub/contracts';

import type { DbExecutor } from '../audit/audit.repository';
import type { DbClient } from '../db/client';
import { DRIZZLE } from '../db/db.constants';
import { auth_user } from '../db/schema/auth.schema';
import {
  content_items,
  content_revisions,
  content_tags,
  content_translations,
} from '../db/schema/content.schema';
import { teacher_profiles, user_profiles } from '../db/schema/identity.schema';
import { tags } from '../db/schema/taxonomy.schema';
import {
  adjustTagUsageCounts,
  countsTowardTagUsage,
  listTagIdsForContentInTx,
  loadContentItemForTagCount,
} from '../taxonomy/tag-usage';
import { media_assets, media_variants } from '../db/schema/media.schema';
import { moderation_reviews } from '../db/schema/moderation.schema';
import { SearchOutboxWriter } from '../search/search-outbox.writer';
import {
  parseContentRevisionSnapshot,
  type ContentRevisionSnapshot,
  type ContentRevisionSnapshotItem,
} from './content-revision-snapshot';
import { PUBLIC_CONTENT_COVER_LABELS } from './content-public-cover';

export type ContentItemRow = typeof content_items.$inferSelect;
export type ContentTranslationRow = typeof content_translations.$inferSelect;
export type ContentRevisionRow = typeof content_revisions.$inferSelect;

export type LatestContentReviewRow = {
  decision: string;
  reason: string | null;
  createdAt: Date;
};

export type InsertContentItemInput = {
  authorId: string;
  categoryId: string;
  type: ContentType;
  originalLocale: LocaleCode;
  accessLevel: AccessLevel;
  videoProvider?: 'youtube' | 'vimeo' | 'self_hosted' | null;
  videoUrl?: string | null;
  videoId?: string | null;
};

export type UpdateContentItemPatch = {
  categoryId?: string;
  coverMediaId?: string | null;
  videoProvider?: 'youtube' | 'vimeo' | 'self_hosted' | null;
  videoUrl?: string | null;
  videoId?: string | null;
  accessLevel?: AccessLevel;
  readingTimeMinutes?: number | null;
  status?: ContentStatus;
  publishedAt?: Date | null;
  deletedAt?: Date | null;
};

export type UpsertTranslationInput = {
  contentId: string;
  locale: LocaleCode;
  title: string;
  slug: string;
  summary: string | null;
  bodyJson: unknown;
  bodyHtml: string;
  bodyText: string;
};

export type SubmitForReviewInput = {
  contentId: string;
  snapshot: unknown;
  createdBy: string;
};

export type UpsertPendingRevisionSnapshotInput = {
  contentId: string;
  /** The row `findPendingRevision` returned, if any — updated in place rather than
   *  stacking a second `in_review` revision for the same content. */
  existingRevisionId: string | undefined;
  snapshot: ContentRevisionSnapshot;
  createdBy: string;
};

/**
 * `ContentRepository#stagePublishedEdit`'s outcome — a discriminated union rather than
 * `ContentRevisionRow | undefined` because `undefined` used to collapse two genuinely
 * different causes into one (MAJOR fix, 2026-08-30 Opus review round 2): the locked
 * `content_items` row no longer qualifying for this path at all (`not_editable` — e.g. a
 * concurrent archive/soft-delete/first-submission-decide won the race for the row lock)
 * versus the pending revision this call's baseline was merged against having been claimed
 * by a moderator's decision mid-flight (`race_lost` — `ContentService#stageRevisionEdit`
 * retries this ONCE from a fresh lock/baseline, same retry-once posture the previous round
 * already established, just now driven off a shape that lets the caller tell the two
 * apart instead of guessing).
 */
export type StagePublishedEditResult =
  | { outcome: 'staged'; revision: ContentRevisionRow }
  | { outcome: 'not_editable' }
  | { outcome: 'race_lost' };

export type ListAuthorItemsCursor = {
  updatedAt: Date;
  id: string;
};

export type ListAuthorItemsParams = {
  authorId: string;
  limit: number;
  after?: ListAuthorItemsCursor;
};

export type ListPublishedFeedCursor = {
  publishedAt: Date;
  id: string;
};

export type ListPublishedPublicParams = {
  limit: number;
  after?: ListPublishedFeedCursor;
  type?: ContentType;
  categoryId?: string;
  tagSlug?: string;
  authorId?: string;
  q?: string;
  authenticated: boolean;
};

export type PublishedSlugMatch = {
  item: ContentItemRow;
  matchedLocale: LocaleCode;
};

export type VerifiedTeacherRow = {
  userId: string;
  firstName: string;
  lastName: string;
  headline: string | null;
  avatarMediaId: string | null;
  followerCount: number;
  displayName: string;
};

export type ListVerifiedTeachersCursor = {
  /** Keyset sort key — matches `ORDER BY follower_count DESC, user_id DESC`. */
  followerCount: number;
  userId: string;
};

export type ListVerifiedTeachersParams = {
  limit: number;
  after?: ListVerifiedTeachersCursor;
};

@Injectable()
export class ContentRepository {
  /** @internal Integration-test seam — runs after outbox enqueue, still inside the repository transaction. */
  private transactionPostEnqueueHook: (() => void) | undefined;

  /**
   * @internal Integration-test seam — awaited by `stagePublishedEdit` right after it
   * acquires the `content_items` row lock (still inside that call's own open transaction),
   * before it reads or writes `content_revisions`. Lets a test hold ONE call's transaction
   * open at a controlled point so a genuinely concurrent second call can be proven to
   * block on the SAME lock — see `content.integration.test.ts`'s mutation-proof lock test.
   */
  private stagePublishedEditPostLockHook: (() => Promise<void>) | undefined;

  constructor(
    @Inject(DRIZZLE) private readonly dbClient: DbClient,
    private readonly searchOutbox: SearchOutboxWriter,
  ) {}

  /** @internal */
  setTransactionPostEnqueueHookForTests(hook: (() => void) | undefined): void {
    this.transactionPostEnqueueHook = hook;
  }

  private invokeTransactionPostEnqueueHook(): void {
    this.transactionPostEnqueueHook?.();
  }

  /** @internal */
  setStagePublishedEditPostLockHookForTests(hook: (() => Promise<void>) | undefined): void {
    this.stagePublishedEditPostLockHook = hook;
  }

  async insertItem(input: InsertContentItemInput): Promise<ContentItemRow> {
    const [row] = await this.dbClient.db
      .insert(content_items)
      .values({
        authorId: input.authorId,
        categoryId: input.categoryId,
        type: input.type,
        originalLocale: input.originalLocale,
        accessLevel: input.accessLevel,
        status: 'draft',
        videoProvider: input.videoProvider ?? null,
        videoUrl: input.videoUrl ?? null,
        videoId: input.videoId ?? null,
      })
      .returning();
    if (!row) {
      throw new Error('content_items insert returned no row');
    }
    return row;
  }

  async findItemById(
    contentId: string,
    executor: DbExecutor = this.dbClient.db,
  ): Promise<ContentItemRow | undefined> {
    const [row] = await executor
      .select()
      .from(content_items)
      .where(and(eq(content_items.id, contentId), isNull(content_items.deletedAt)))
      .limit(1);
    return row;
  }

  async listItemsByAuthorPaginated(params: ListAuthorItemsParams): Promise<ContentItemRow[]> {
    const baseWhere = and(
      eq(content_items.authorId, params.authorId),
      isNull(content_items.deletedAt),
    );

    const cursorWhere =
      params.after === undefined
        ? baseWhere
        : and(
            baseWhere,
            or(
              lt(content_items.updatedAt, params.after.updatedAt),
              and(
                eq(content_items.updatedAt, params.after.updatedAt),
                lt(content_items.id, params.after.id),
              ),
            ),
          );

    return this.dbClient.db
      .select()
      .from(content_items)
      .where(cursorWhere)
      .orderBy(desc(content_items.updatedAt), desc(content_items.id))
      .limit(params.limit);
  }

  async listTranslationsForContentIds(contentIds: string[]): Promise<ContentTranslationRow[]> {
    if (contentIds.length === 0) {
      return [];
    }
    return this.dbClient.db
      .select()
      .from(content_translations)
      .where(inArray(content_translations.contentId, contentIds));
  }

  async updateItem(contentId: string, patch: UpdateContentItemPatch): Promise<ContentItemRow> {
    const [row] = await this.dbClient.db
      .update(content_items)
      .set(patch)
      .where(and(eq(content_items.id, contentId), isNull(content_items.deletedAt)))
      .returning();
    if (!row) {
      throw new Error('content_items update returned no row');
    }
    return row;
  }

  /**
   * `in_review` → `published`, gated by `status = 'in_review'` in the `WHERE` clause —
   * the atomic concurrency guard for moderation's decide() (see `ModerationService`'s own
   * comment). A losing concurrent decision matches zero rows and gets `undefined` back
   * instead of a row; the caller (`ContentService#publish`) maps that to
   * `ALREADY_DECIDED`. Because the predicate guarantees the prior status was `in_review`,
   * which never counts toward `usage_count` (`countsTowardTagUsage`), a successful
   * transition always credits tag usage — no need to read the prior row first.
   *
   * `executor` defaults to the top-level `db` (a standalone call opens its own
   * transaction, as before); `ModerationService#decide()` passes its own open
   * transaction so this becomes a savepoint nested inside it — Drizzle 0.45.2 nests
   * `.transaction()` calls via savepoints on `node-postgres` (verified against the
   * installed version), so this needs no other change to stay atomic with the caller's
   * `moderation_reviews` insert.
   */
  async publishItem(
    contentId: string,
    publishedAt: Date,
    executor: DbExecutor = this.dbClient.db,
  ): Promise<ContentItemRow | undefined> {
    return executor.transaction(async (tx) => {
      const [row] = await tx
        .update(content_items)
        .set({ status: 'published', publishedAt })
        .where(
          and(
            eq(content_items.id, contentId),
            eq(content_items.status, 'in_review'),
            isNull(content_items.deletedAt),
          ),
        )
        .returning();
      if (!row) {
        return undefined;
      }

      const tagIds = await listTagIdsForContentInTx(tx, contentId);
      await adjustTagUsageCounts(tx, tagIds, 1);

      await this.searchOutbox.enqueue(tx, {
        entity: 'content',
        entityId: contentId,
        locale: null,
        op: 'upsert',
      });
      this.invokeTransactionPostEnqueueHook();
      return row;
    });
  }

  /**
   * `in_review` → `rejected` (moderation reject/changes_requested — `backend/src/moderation`).
   * No tag-usage adjustment and no search-outbox write: `in_review` never counted toward
   * `usage_count` (`countsTowardTagUsage`) and was never indexed, so leaving `in_review`
   * without ever having been `published` changes neither. Same atomic gate as
   * `publishItem` above — `undefined` on zero rows, mapped to `ALREADY_DECIDED` by
   * `ContentService#reject`.
   */
  async rejectItem(
    contentId: string,
    executor: DbExecutor = this.dbClient.db,
  ): Promise<ContentItemRow | undefined> {
    const [row] = await executor
      .update(content_items)
      .set({ status: 'rejected' })
      .where(
        and(
          eq(content_items.id, contentId),
          eq(content_items.status, 'in_review'),
          isNull(content_items.deletedAt),
        ),
      )
      .returning();
    return row;
  }

  /**
   * `draft`/`rejected`/`published` → `archived`, refused with `undefined` while ANY
   * `content_revisions` row for this content is `in_review` — a first-submission's own
   * pending review as much as a published-edit's (owner ruling, 2026-08-30, finding 5:
   * "block archive AND soft-delete while ANY review is pending, first submissions
   * included"). `softDeleteItem` below runs the identical gate.
   *
   * Race-safe shape (MAJOR fix, 2026-08-30 Opus review round 2 — the previous round's
   * `NOT EXISTS`-in-`WHERE` version raced a concurrent `ContentRepository#stagePublishedEdit`
   * insert under READ COMMITTED with no shared lock forcing an order between the two):
   * `SELECT … FOR UPDATE` on the `content_items` row FIRST, THEN check `content_revisions`
   * under that lock, THEN the gated `UPDATE`. `stagePublishedEdit` takes the SAME lock, in
   * the SAME order (`content_items` before ever touching `content_revisions`) — so the two
   * flows always fully serialize through this one row lock: whichever of a concurrent edit
   * and a concurrent archive/delete acquires it first runs to completion (commit or
   * rollback) before the other's own attempt to acquire that SAME lock can even begin, so
   * there is never an "in between" for a revision to land in, in EITHER direction — and
   * because neither flow ever needs the OTHER's lock while holding its own (this method
   * never touches `content_revisions` before it already holds the `content_items` lock,
   * and `stagePublishedEdit` never blocks on a `content_items` lock while holding a
   * `content_revisions` one), a lock-wait cycle between the two can never form either.
   */
  async archiveItem(contentId: string): Promise<ContentItemRow | undefined> {
    return this.dbClient.db.transaction(async (tx) => {
      const [item] = await tx
        .select()
        .from(content_items)
        .where(eq(content_items.id, contentId))
        .for('update');
      if (item === undefined) {
        throw new Error('content_items archive: not found');
      }

      const [pending] = await tx
        .select({ id: content_revisions.id })
        .from(content_revisions)
        .where(
          and(
            eq(content_revisions.contentId, contentId),
            eq(content_revisions.status, 'in_review'),
          ),
        )
        .limit(1);
      if (pending !== undefined) {
        return undefined;
      }

      const [row] = await tx
        .update(content_items)
        .set({ status: 'archived' })
        .where(and(eq(content_items.id, contentId), isNull(content_items.deletedAt)))
        .returning();
      if (!row) {
        return undefined;
      }

      if (countsTowardTagUsage(item.status, item.deletedAt)) {
        const tagIds = await listTagIdsForContentInTx(tx, contentId);
        await adjustTagUsageCounts(tx, tagIds, -1);
      }
      if (item.status === 'published') {
        await this.searchOutbox.enqueue(tx, {
          entity: 'content',
          entityId: contentId,
          locale: null,
          op: 'delete',
        });
      }
      return row;
    });
  }

  /**
   * Soft delete, gated identically to `archiveItem` above — same `content_items` FOR
   * UPDATE lock order, same "any `in_review` revision blocks it" rule (owner ruling,
   * 2026-08-30, finding 5). `undefined` means the gate refused it; the caller
   * (`ContentService#softDelete`) maps that to `409 REVISION_PENDING`, same as archive.
   */
  async softDeleteItem(contentId: string, deletedAt: Date): Promise<ContentItemRow | undefined> {
    return this.dbClient.db.transaction(async (tx) => {
      const [item] = await tx
        .select()
        .from(content_items)
        .where(eq(content_items.id, contentId))
        .for('update');
      if (item === undefined) {
        throw new Error('content_items soft delete: not found');
      }

      const [pending] = await tx
        .select({ id: content_revisions.id })
        .from(content_revisions)
        .where(
          and(
            eq(content_revisions.contentId, contentId),
            eq(content_revisions.status, 'in_review'),
          ),
        )
        .limit(1);
      if (pending !== undefined) {
        return undefined;
      }

      if (countsTowardTagUsage(item.status, item.deletedAt)) {
        const tagIds = await listTagIdsForContentInTx(tx, contentId);
        await adjustTagUsageCounts(tx, tagIds, -1);
      }

      const [row] = await tx
        .update(content_items)
        .set({ deletedAt })
        .where(and(eq(content_items.id, contentId), isNull(content_items.deletedAt)))
        .returning();
      if (!row) {
        throw new Error('content_items soft-delete update returned no row');
      }
      if (row.status === 'published') {
        await this.searchOutbox.enqueue(tx, {
          entity: 'content',
          entityId: contentId,
          locale: null,
          op: 'delete',
        });
      }
      return row;
    });
  }

  /**
   * The latest `moderation_reviews` decision for this content item (owner ruling,
   * 2026-08-29 — `GET /content/mine/{id}`'s `latestReview`), so the author can read why
   * it was rejected. `target_type` is part of the lookup predicate — `moderation_reviews`
   * is a shared table across four target types and `target_id` alone is not guaranteed
   * unique across them (mirrors `ModerationRepository#findLatestReviewRevisionNos`'
   * MINOR-8 fix, same table, same reasoning). `undefined` when never decided.
   */
  async findLatestReview(contentId: string): Promise<LatestContentReviewRow | undefined> {
    const [row] = await this.dbClient.db
      .select({
        decision: moderation_reviews.decision,
        reason: moderation_reviews.reason,
        createdAt: moderation_reviews.createdAt,
      })
      .from(moderation_reviews)
      .where(
        and(
          eq(moderation_reviews.targetType, 'content'),
          eq(moderation_reviews.targetId, contentId),
        ),
      )
      .orderBy(desc(moderation_reviews.createdAt))
      .limit(1);
    return row;
  }

  async listTranslations(
    contentId: string,
    executor: DbExecutor = this.dbClient.db,
  ): Promise<ContentTranslationRow[]> {
    return executor
      .select()
      .from(content_translations)
      .where(eq(content_translations.contentId, contentId));
  }

  async findTranslation(
    contentId: string,
    locale: LocaleCode,
    executor: DbExecutor = this.dbClient.db,
  ): Promise<ContentTranslationRow | undefined> {
    const [row] = await executor
      .select()
      .from(content_translations)
      .where(
        and(eq(content_translations.contentId, contentId), eq(content_translations.locale, locale)),
      )
      .limit(1);
    return row;
  }

  async upsertTranslation(input: UpsertTranslationInput): Promise<ContentTranslationRow> {
    const [row] = await this.dbClient.db
      .insert(content_translations)
      .values({
        contentId: input.contentId,
        locale: input.locale,
        title: input.title,
        slug: input.slug,
        summary: input.summary,
        bodyJson: input.bodyJson,
        bodyHtml: input.bodyHtml,
        bodyText: input.bodyText,
      })
      .onConflictDoUpdate({
        target: [content_translations.contentId, content_translations.locale],
        set: {
          title: input.title,
          slug: input.slug,
          summary: input.summary,
          bodyJson: input.bodyJson,
          bodyHtml: input.bodyHtml,
          bodyText: input.bodyText,
        },
      })
      .returning();
    if (!row) {
      throw new Error('content_translations upsert returned no row');
    }
    return row;
  }

  async deleteTranslation(contentId: string, locale: LocaleCode): Promise<boolean> {
    const deleted = await this.dbClient.db
      .delete(content_translations)
      .where(
        and(eq(content_translations.contentId, contentId), eq(content_translations.locale, locale)),
      )
      .returning({ id: content_translations.id });
    return deleted.length > 0;
  }

  async slugTakenByOtherContent(
    locale: LocaleCode,
    slug: string,
    contentId: string,
  ): Promise<boolean> {
    const [row] = await this.dbClient.db
      .select({ id: content_translations.id })
      .from(content_translations)
      .where(
        and(
          eq(content_translations.locale, locale),
          eq(content_translations.slug, slug),
          ne(content_translations.contentId, contentId),
        ),
      )
      .limit(1);
    return row !== undefined;
  }

  async submitForReview(input: SubmitForReviewInput): Promise<ContentItemRow> {
    return this.dbClient.db.transaction(async (tx) => {
      const [maxRow] = await tx
        .select({ maxNo: max(content_revisions.revisionNo) })
        .from(content_revisions)
        .where(eq(content_revisions.contentId, input.contentId));
      const revisionNo = (maxRow?.maxNo ?? 0) + 1;

      await tx.insert(content_revisions).values({
        contentId: input.contentId,
        revisionNo,
        snapshot: input.snapshot,
        status: 'in_review',
        createdBy: input.createdBy,
      });

      const [row] = await tx
        .update(content_items)
        .set({ status: 'in_review' })
        .where(and(eq(content_items.id, input.contentId), isNull(content_items.deletedAt)))
        .returning();
      if (!row) {
        throw new Error('content_items submit update returned no row');
      }
      return row;
    });
  }

  /**
   * The (at most one, by construction — see `upsertPendingRevisionSnapshot`) pending
   * published-edit revision for a content item, latest `revision_no` first —
   * `03-ARCHITECTURE.md` § 2's "published --> in_review: teacher edits published item".
   * `undefined` when nothing is staged (first edit since the item was last decided).
   */
  async findPendingRevision(
    contentId: string,
    executor: DbExecutor = this.dbClient.db,
  ): Promise<ContentRevisionRow | undefined> {
    const [row] = await executor
      .select()
      .from(content_revisions)
      .where(
        and(eq(content_revisions.contentId, contentId), eq(content_revisions.status, 'in_review')),
      )
      .orderBy(desc(content_revisions.revisionNo))
      .limit(1);
    return row;
  }

  /**
   * Get-or-create for the pending published-edit revision: updates
   * `input.existingRevisionId`'s snapshot in place when the caller already found one
   * (accumulating several edits into ONE revision awaiting review, rather than stacking a
   * fresh `content_revisions` row per PATCH/PUT/DELETE call), otherwise inserts a new
   * `in_review` row at `revision_no = max + 1`.
   *
   * The update-in-place branch is gated `WHERE id = … AND status = 'in_review'`
   * (CRITICAL fix, 2026-08-30) — without it, a teacher's edit racing a moderator's
   * decision on the SAME revision (`claimPendingRevision` above flips it to `published`/
   * `rejected`) would silently land on the now-decided row, overwriting the historical
   * record of what was approved/rejected, while the edit itself never reaches the queue
   * (every reader filters `status = 'in_review'`). `undefined` on zero rows tells the
   * caller (`ContentService`) the merge it built `input.snapshot` from is stale; it must
   * not fall back to inserting that stale snapshot as a new row either — the baseline it
   * was merged against is gone — so it re-runs the whole staging flow from a fresh
   * baseline instead (`ContentService`'s own retry, not this method's job).
   *
   * The insert branch keeps the same max-then-insert shape as `submitForReview` above,
   * with the same pre-existing race window: two concurrent calls can compute the same
   * `revision_no` and one loses to the `unique(content_id, revision_no)` constraint with a
   * raw `23505` unique-violation the caller does not currently catch. For THIS branch
   * (nothing pending yet) that is a double-click or a client retry on the same edit, not a
   * genuinely contended resource — still a real failure mode a caller could hit, just an
   * accepted one (item 4, 2026-08-30 review), not silently assumed away.
   */
  async upsertPendingRevisionSnapshot(
    input: UpsertPendingRevisionSnapshotInput,
    executor: DbExecutor = this.dbClient.db,
  ): Promise<ContentRevisionRow | undefined> {
    if (input.existingRevisionId !== undefined) {
      const [row] = await executor
        .update(content_revisions)
        .set({ snapshot: input.snapshot })
        .where(
          and(
            eq(content_revisions.id, input.existingRevisionId),
            eq(content_revisions.status, 'in_review'),
          ),
        )
        .returning();
      return row;
    }

    return executor.transaction(async (tx) => {
      const [maxRow] = await tx
        .select({ maxNo: max(content_revisions.revisionNo) })
        .from(content_revisions)
        .where(eq(content_revisions.contentId, input.contentId));
      const revisionNo = (maxRow?.maxNo ?? 0) + 1;

      try {
        const [row] = await tx
          .insert(content_revisions)
          .values({
            contentId: input.contentId,
            revisionNo,
            snapshot: input.snapshot,
            status: 'in_review',
            createdBy: input.createdBy,
          })
          .returning();
        if (!row) {
          throw new Error('content_revisions insert returned no row');
        }
        return row;
      } catch (error) {
        // Belt for `content_revisions_one_pending_idx` (the partial unique index on
        // `(content_id) WHERE status = 'in_review'` — MAJOR fix, 2026-08-30 Opus review
        // round 2). `ContentRepository#stagePublishedEdit`'s `content_items` row lock
        // should make this branch unreachable in practice — every concurrent staging call
        // for the SAME content is already serialized before it ever reaches here. Caught
        // anyway so a violated invariant surfaces as the SAME "stale, re-run from a fresh
        // baseline" signal `undefined` already carries for the update-in-place branch
        // above, never an unhandled `500`.
        if (this.isUniqueViolation(error)) {
          return undefined;
        }
        throw error;
      }
    });
  }

  /**
   * Builds a fresh `content_revisions.snapshot` from the LIVE row/translations —
   * `stagePublishedEdit`'s baseline when nothing is staged yet (first edit since the item
   * was last decided). Moved here from `ContentService` (MAJOR fix, 2026-08-30 Opus review
   * round 2) so the whole read-baseline → merge → get-or-create-write flow can run inside
   * ONE locked transaction (`stagePublishedEdit` below) instead of two separate,
   * independently-racing repository calls.
   */
  private buildLiveRevisionSnapshot(
    row: ContentItemRow,
    translations: ContentTranslationRow[],
  ): ContentRevisionSnapshot {
    return {
      item: {
        categoryId: row.categoryId,
        coverMediaId: row.coverMediaId,
        videoProvider: row.videoProvider,
        videoUrl: row.videoUrl,
        videoId: row.videoId,
        accessLevel: row.accessLevel as ContentRevisionSnapshotItem['accessLevel'],
        readingTimeMinutes: row.readingTimeMinutes,
      },
      translations: translations.map((tr) => ({
        locale: tr.locale,
        title: tr.title,
        slug: tr.slug,
        summary: tr.summary,
        bodyJson: tr.bodyJson,
        bodyHtml: tr.bodyHtml,
        bodyText: tr.bodyText,
      })),
    };
  }

  /**
   * Stages a published-edit mutation into the pending revision, all inside ONE
   * transaction that locks the `content_items` row FIRST (CRITICAL/MAJOR fix, 2026-08-30
   * Opus review round 2 — findings 1 and 2). Every caller of this method for the SAME
   * `contentId` therefore fully serializes: the second caller's `FOR UPDATE` blocks until
   * the first's transaction commits (or rolls back), so its own `findPendingRevision` read
   * — run AFTER acquiring the lock, inside this SAME transaction — sees the first edit's
   * already-committed snapshot and `buildSnapshot` merges onto THAT, rather than the two
   * clobbering each other's whole-snapshot replace (MAJOR-2, edit-vs-edit lost update: an
   * integration test proves two sequential-under-lock edits both survive in the final
   * merged snapshot). The same lock, in the same order, is what `archiveItem`/
   * `softDeleteItem` take — see those methods' own comments for why that makes the two
   * directions deadlock-free.
   *
   * Returns a `not_editable` outcome when the locked row no longer qualifies for this path
   * at all — missing, soft-deleted, or no longer `published` (e.g. concurrently archived,
   * which this SAME lock ordering makes impossible to race past silently). Returns
   * `race_lost` when the merge lands on a revision a moderator's decision claimed
   * mid-flight (`upsertPendingRevisionSnapshot` returning `undefined`, either branch) —
   * `ContentService#stageRevisionEdit` retries this method ONCE from a fresh lock/baseline
   * on that outcome.
   */
  async stagePublishedEdit(
    contentId: string,
    createdBy: string,
    buildSnapshot: (baseline: ContentRevisionSnapshot) => ContentRevisionSnapshot,
  ): Promise<StagePublishedEditResult> {
    return this.dbClient.db.transaction(async (tx) => {
      const [locked] = await tx
        .select()
        .from(content_items)
        .where(eq(content_items.id, contentId))
        .for('update');
      if (locked === undefined || locked.status !== 'published' || locked.deletedAt !== null) {
        return { outcome: 'not_editable' };
      }
      if (this.stagePublishedEditPostLockHook !== undefined) {
        await this.stagePublishedEditPostLockHook();
      }

      const pending = await this.findPendingRevision(contentId, tx);
      const baseline =
        pending !== undefined
          ? parseContentRevisionSnapshot(pending.snapshot)
          : this.buildLiveRevisionSnapshot(locked, await this.listTranslations(contentId, tx));

      const result = await this.upsertPendingRevisionSnapshot(
        {
          contentId,
          existingRevisionId: pending?.id,
          snapshot: buildSnapshot(baseline),
          createdBy,
        },
        tx,
      );
      if (result === undefined) {
        return { outcome: 'race_lost' };
      }
      return { outcome: 'staged', revision: result };
    });
  }

  /**
   * Atomically claims the pending revision for a decision, `WHERE status = 'in_review'` —
   * the same status-gated `UPDATE ... RETURNING` concurrency pattern as `publishItem`/
   * `rejectItem` above. Two different callers rely on it (`ContentService#publish`/
   * `reject`): the FIRST-submission decide path, where `content_items.status` is the real
   * gate and this is best-effort bookkeeping for a column `04-DATA-MODEL.md` documents but
   * that was never written before this; and the PUBLISHED-EDIT decide path, where THIS is
   * the only gate — `content_items.status` never leaves `published` for that path, so
   * there is no target-table `UPDATE` to race against instead.
   *
   * Targets AT MOST ONE row — the same `revision_no DESC` tie-break `findPendingRevision`
   * uses — via an `id IN (subquery ORDER BY … LIMIT 1)` predicate rather than a bare
   * `WHERE content_id = … AND status = 'in_review'` (defensive fix, 2026-08-30 Opus review
   * round 2, finding 1). The bare form has no `LIMIT`: if the one-pending invariant were
   * ever violated (the partial unique index broken, or a manual DB fix gone wrong), it
   * would flip EVERY matching row in one `UPDATE` — an arbitrary second `in_review`
   * revision silently decided alongside the one the caller meant, never surfaced as an
   * error. Repeating `content_id`/`status` on the outer `UPDATE`'s own `WHERE`, not just
   * the subquery, mirrors `SearchDrainService#claimBatch`'s same belt-and-braces reasoning:
   * the id list alone would still correctly target one row, but re-checking the predicate
   * on the statement that actually writes costs nothing and never relies solely on an id
   * captured in a separate sub-select.
   */
  async claimPendingRevision(
    contentId: string,
    status: 'published' | 'rejected',
    executor: DbExecutor = this.dbClient.db,
  ): Promise<ContentRevisionRow | undefined> {
    const candidateIds = executor
      .select({ id: content_revisions.id })
      .from(content_revisions)
      .where(
        and(eq(content_revisions.contentId, contentId), eq(content_revisions.status, 'in_review')),
      )
      .orderBy(desc(content_revisions.revisionNo))
      .limit(1);

    const [row] = await executor
      .update(content_revisions)
      .set({ status })
      .where(
        and(
          inArray(content_revisions.id, candidateIds),
          eq(content_revisions.contentId, contentId),
          eq(content_revisions.status, 'in_review'),
        ),
      )
      .returning();
    return row;
  }

  /**
   * Swap-on-approve for a published-edit revision (`03-ARCHITECTURE.md` § 2): writes the
   * just-claimed revision's snapshot into the live `content_items`/`content_translations`
   * rows — the ONLY place those tables change for this path, since `patchContent`/
   * `upsertTranslation`/`deleteTranslation` never touch them while `published` (they stage
   * into `content_revisions` instead — see those methods and `claimPendingRevision`
   * above). Reconciles the full translation set: upserts every locale the snapshot
   * carries and deletes any live locale the snapshot dropped (mirrors what
   * `deleteTranslation` would have done live, had the item not been published).
   *
   * Same nested-`.transaction()` savepoint pattern as `publishItem` above (Drizzle 0.45.2
   * on `node-postgres` nests via savepoints) so this stays atomic with the caller's
   * `moderation_reviews` insert when `executor` is `ModerationService#decide()`'s open
   * transaction. The `search_outbox` row is written in the same transaction (ADR-002 /
   * hard rule 8) — approving an edit to already-indexed content must re-index it, exactly
   * like `publishItem`'s own enqueue for a first-time publish.
   *
   * Accepted property (item 3, 2026-08-30 review): `snapshot` was validated (ADR-005
   * node/mark allow-list, video URL parsing, etc.) once, at staging time
   * (`upsertPendingRevisionSnapshot`'s callers in `ContentService`), not re-validated here
   * on approve. This mirrors the FIRST-submission path exactly — `publishItem` above never
   * re-validates `submitForReview`'s snapshot either — so it is a pre-existing, consistent
   * property of the whole publish/approve flow, not a gap specific to published edits.
   */
  async applyRevisionSnapshot(
    contentId: string,
    snapshot: ContentRevisionSnapshot,
    executor: DbExecutor = this.dbClient.db,
  ): Promise<ContentItemRow> {
    return executor.transaction(async (tx) => {
      const [row] = await tx
        .update(content_items)
        .set({
          categoryId: snapshot.item.categoryId,
          coverMediaId: snapshot.item.coverMediaId,
          videoProvider: snapshot.item.videoProvider,
          videoUrl: snapshot.item.videoUrl,
          videoId: snapshot.item.videoId,
          accessLevel: snapshot.item.accessLevel,
          readingTimeMinutes: snapshot.item.readingTimeMinutes,
        })
        .where(and(eq(content_items.id, contentId), eq(content_items.status, 'published')))
        .returning();
      if (!row) {
        throw new Error('content_items revision-swap update returned no row');
      }

      for (const tr of snapshot.translations) {
        await tx
          .insert(content_translations)
          .values({
            contentId,
            locale: tr.locale,
            title: tr.title,
            slug: tr.slug,
            summary: tr.summary,
            bodyJson: tr.bodyJson,
            bodyHtml: tr.bodyHtml,
            bodyText: tr.bodyText,
          })
          .onConflictDoUpdate({
            target: [content_translations.contentId, content_translations.locale],
            set: {
              title: tr.title,
              slug: tr.slug,
              summary: tr.summary,
              bodyJson: tr.bodyJson,
              bodyHtml: tr.bodyHtml,
              bodyText: tr.bodyText,
            },
          });
      }

      // MAJOR fix, 2026-08-30 Opus review round 2, finding 7: `.returning()` here is
      // load-bearing, not decorative. A dropped locale's OWN search-index document
      // (`searchDocumentId(contentId, locale)`) is never touched by the `op: 'upsert',
      // locale: null` enqueue below — that plan only re-derives documents for locales
      // still present in `content_translations` after this swap (`SearchDrainDocumentBuilder
      // #resolveContentLocales`, called with `locale: null`, reads the LIVE table, which by
      // then no longer has the dropped row). Without a dedicated per-locale delete, a
      // locale a teacher removed from a published item stays searchable forever.
      const keptLocales = snapshot.translations.map((tr) => tr.locale);
      let droppedLocales: LocaleCode[] = [];
      if (keptLocales.length > 0) {
        const deleted = await tx
          .delete(content_translations)
          .where(
            and(
              eq(content_translations.contentId, contentId),
              not(inArray(content_translations.locale, keptLocales)),
            ),
          )
          .returning({ locale: content_translations.locale });
        droppedLocales = deleted.map((deletedRow) => deletedRow.locale);
      }

      await this.searchOutbox.enqueue(tx, {
        entity: 'content',
        entityId: contentId,
        locale: null,
        op: 'upsert',
      });
      for (const locale of droppedLocales) {
        await this.searchOutbox.enqueue(tx, {
          entity: 'content',
          entityId: contentId,
          locale,
          op: 'delete',
        });
      }
      this.invokeTransactionPostEnqueueHook();

      return row;
    });
  }

  /**
   * Claims + applies a pending published-edit revision atomically, locking `content_items`
   * FIRST (`SELECT … FOR UPDATE`) — the SAME lock, in the SAME order,
   * `stagePublishedEdit` takes (`content_items` before `content_revisions`) — MAJOR fix,
   * 2026-08-30 Opus review round 2, finding 4. Matching the order on both sides is what
   * makes the two flows deadlock-free: whichever of a concurrent edit and a concurrent
   * approve acquires the `content_items` lock first fully completes (commits or rolls
   * back) before the other's own attempt to acquire that SAME lock can even begin touching
   * `content_revisions`, so a lock-wait cycle spanning the two tables can never form. (The
   * `reject` published-edit path, `ContentService#reject`, does not need this — it only
   * ever touches `content_revisions`, one table, so no cross-table cycle is possible there
   * regardless of lock order.)
   *
   * `undefined` in two distinct cases the caller (`ContentService#approvePublishedEditRevision`)
   * both map to `409 ALREADY_DECIDED`, same posture `reject`'s published-edit branch
   * already had for `claimPendingRevision` alone: the locked row is no longer `published`
   * by the time this runs (any other status means "this path no longer applies" — no
   * separate code needed, `publish`/`reject`'s own first-submission `ALREADY_DECIDED`
   * already collapses several stale-status causes into the one code), or the claim found
   * no `in_review` revision (already decided by a concurrent call). `executor` defaults to
   * the top-level `db` for a standalone `/content/{id}/publish` call;
   * `ModerationService#decide()` passes its own open transaction so this nests via
   * savepoint (Drizzle 0.45.2 on `node-postgres`), same pattern `applyRevisionSnapshot`/
   * `publishItem` already use.
   */
  async claimAndApplyPendingRevision(
    contentId: string,
    executor: DbExecutor = this.dbClient.db,
  ): Promise<ContentItemRow | undefined> {
    return executor.transaction(async (tx) => {
      const [locked] = await tx
        .select()
        .from(content_items)
        .where(eq(content_items.id, contentId))
        .for('update');
      if (locked === undefined || locked.status !== 'published' || locked.deletedAt !== null) {
        return undefined;
      }

      const claimed = await this.claimPendingRevision(contentId, 'published', tx);
      if (claimed === undefined) {
        return undefined;
      }

      const snapshot = parseContentRevisionSnapshot(claimed.snapshot);
      return this.applyRevisionSnapshot(contentId, snapshot, tx);
    });
  }

  isUniqueViolation(error: unknown): boolean {
    return (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      (error as { code: string }).code === '23505'
    );
  }

  private publishedVisibilityWhere(authenticated: boolean) {
    const accessWhere = authenticated
      ? inArray(content_items.accessLevel, ['public', 'registered'])
      : eq(content_items.accessLevel, 'public');

    return and(eq(content_items.status, 'published'), isNull(content_items.deletedAt), accessWhere);
  }

  async listPublishedPublic(params: ListPublishedPublicParams): Promise<ContentItemRow[]> {
    const visibility = this.publishedVisibilityWhere(params.authenticated);

    const filters = [visibility];

    if (params.type !== undefined) {
      filters.push(eq(content_items.type, params.type));
    }
    if (params.categoryId !== undefined) {
      filters.push(eq(content_items.categoryId, params.categoryId));
    }
    if (params.authorId !== undefined) {
      filters.push(eq(content_items.authorId, params.authorId));
    }
    if (params.tagSlug !== undefined) {
      filters.push(
        exists(
          this.dbClient.db
            .select({ one: sql`1` })
            .from(content_tags)
            .innerJoin(tags, eq(content_tags.tagId, tags.id))
            .where(
              and(eq(content_tags.contentId, content_items.id), eq(tags.slug, params.tagSlug)),
            ),
        ),
      );
    }
    if (params.q !== undefined && params.q.trim().length > 0) {
      const needle = params.q.trim().toLowerCase().replaceAll('%', '\\%').replaceAll('_', '\\_');
      filters.push(
        exists(
          this.dbClient.db
            .select({ one: sql`1` })
            .from(content_translations)
            .where(
              and(
                eq(content_translations.contentId, content_items.id),
                ilike(content_translations.titleNorm, `%${needle}%`),
              ),
            ),
        ),
      );
    }

    if (params.after !== undefined) {
      filters.push(
        or(
          lt(content_items.publishedAt, params.after.publishedAt),
          and(
            eq(content_items.publishedAt, params.after.publishedAt),
            lt(content_items.id, params.after.id),
          ),
        ),
      );
    }

    return this.dbClient.db
      .select()
      .from(content_items)
      .where(and(...filters))
      .orderBy(desc(content_items.publishedAt), desc(content_items.id))
      .limit(params.limit);
  }

  async findPublishedItemById(contentId: string): Promise<ContentItemRow | undefined> {
    const [row] = await this.dbClient.db
      .select()
      .from(content_items)
      .where(
        and(
          eq(content_items.id, contentId),
          eq(content_items.status, 'published'),
          isNull(content_items.deletedAt),
        ),
      )
      .limit(1);
    return row;
  }

  async findPublishedBySlug(
    slug: string,
    preferredLocale: LocaleCode,
  ): Promise<PublishedSlugMatch | undefined> {
    const rows = await this.dbClient.db
      .select({
        item: content_items,
        locale: content_translations.locale,
      })
      .from(content_translations)
      .innerJoin(content_items, eq(content_translations.contentId, content_items.id))
      .where(
        and(
          eq(content_translations.slug, slug),
          eq(content_items.status, 'published'),
          isNull(content_items.deletedAt),
        ),
      );

    if (rows.length === 0) {
      return undefined;
    }

    const preferred = rows.find((row) => row.locale === preferredLocale);
    const picked = preferred ?? rows[0];
    if (picked === undefined) {
      return undefined;
    }

    return { item: picked.item, matchedLocale: picked.locale };
  }

  async listTagIdsForContent(contentId: string): Promise<string[]> {
    const rows = await this.dbClient.db
      .select({ tagId: content_tags.tagId })
      .from(content_tags)
      .where(eq(content_tags.contentId, contentId));
    return rows.map((row) => row.tagId);
  }

  async listTagIdsForContentIds(
    contentIds: string[],
  ): Promise<{ contentId: string; tagId: string }[]> {
    if (contentIds.length === 0) {
      return [];
    }
    return this.dbClient.db
      .select({ contentId: content_tags.contentId, tagId: content_tags.tagId })
      .from(content_tags)
      .where(inArray(content_tags.contentId, contentIds));
  }

  async listRelatedPublished(
    contentId: string,
    categoryId: string,
    limit: number,
    authenticated: boolean,
  ): Promise<ContentItemRow[]> {
    const visibility = this.publishedVisibilityWhere(authenticated);

    return this.dbClient.db
      .select()
      .from(content_items)
      .where(
        and(
          visibility,
          eq(content_items.categoryId, categoryId),
          not(eq(content_items.id, contentId)),
        ),
      )
      .orderBy(desc(content_items.publishedAt), desc(content_items.id))
      .limit(limit);
  }

  async incrementViewCount(contentId: string): Promise<void> {
    await this.dbClient.db
      .update(content_items)
      .set({ viewCount: sql`${content_items.viewCount} + 1` })
      .where(eq(content_items.id, contentId));
  }

  async listVerifiedTeachers(params: ListVerifiedTeachersParams): Promise<VerifiedTeacherRow[]> {
    const baseWhere = eq(teacher_profiles.status, 'verified');

    const cursorWhere =
      params.after === undefined
        ? baseWhere
        : and(
            baseWhere,
            or(
              lt(teacher_profiles.followerCount, params.after.followerCount),
              and(
                eq(teacher_profiles.followerCount, params.after.followerCount),
                lt(teacher_profiles.userId, params.after.userId),
              ),
            ),
          );

    const rows = await this.dbClient.db
      .select({
        userId: teacher_profiles.userId,
        firstName: user_profiles.firstName,
        lastName: user_profiles.lastName,
        headline: teacher_profiles.headline,
        avatarMediaId: user_profiles.avatarMediaId,
        followerCount: teacher_profiles.followerCount,
        displayName: auth_user.name,
      })
      .from(teacher_profiles)
      .innerJoin(user_profiles, eq(teacher_profiles.userId, user_profiles.userId))
      .innerJoin(auth_user, eq(teacher_profiles.userId, auth_user.id))
      .where(cursorWhere)
      .orderBy(desc(teacher_profiles.followerCount), desc(teacher_profiles.userId))
      .limit(params.limit);

    return rows;
  }

  async findVerifiedTeacherById(userId: string): Promise<VerifiedTeacherRow | undefined> {
    const [row] = await this.dbClient.db
      .select({
        userId: teacher_profiles.userId,
        firstName: user_profiles.firstName,
        lastName: user_profiles.lastName,
        headline: teacher_profiles.headline,
        avatarMediaId: user_profiles.avatarMediaId,
        followerCount: teacher_profiles.followerCount,
        displayName: auth_user.name,
      })
      .from(teacher_profiles)
      .innerJoin(user_profiles, eq(teacher_profiles.userId, user_profiles.userId))
      .innerJoin(auth_user, eq(teacher_profiles.userId, auth_user.id))
      .where(and(eq(teacher_profiles.userId, userId), eq(teacher_profiles.status, 'verified')))
      .limit(1);
    return row;
  }

  /** Ready cover assets with variant rows — pending/failed ids are omitted. */
  async listReadyCoverVariantsForMediaIds(mediaIds: string[]): Promise<
    Array<{
      mediaId: string;
      blurhash: string | null;
      label: string;
      format: string;
    }>
  > {
    if (mediaIds.length === 0) {
      return [];
    }
    return this.dbClient.db
      .select({
        mediaId: media_assets.id,
        blurhash: media_assets.blurhash,
        label: media_variants.label,
        format: media_variants.format,
      })
      .from(media_assets)
      .innerJoin(media_variants, eq(media_variants.mediaId, media_assets.id))
      .where(
        and(
          inArray(media_assets.id, mediaIds),
          eq(media_assets.status, 'ready'),
          inArray(media_variants.label, [...PUBLIC_CONTENT_COVER_LABELS]),
        ),
      );
  }

  async attachContentTag(contentId: string, tagId: string): Promise<void> {
    await this.dbClient.db.transaction(async (tx) => {
      const item = await loadContentItemForTagCount(tx, contentId);
      if (item === undefined) {
        throw new Error('content_items attach tag: not found');
      }

      const inserted = await tx
        .insert(content_tags)
        .values({ contentId, tagId })
        .onConflictDoNothing()
        .returning({ tagId: content_tags.tagId });

      if (inserted.length > 0 && countsTowardTagUsage(item.status, item.deletedAt)) {
        await adjustTagUsageCounts(tx, [tagId], 1);
      }
    });
  }

  async detachContentTag(contentId: string, tagId: string): Promise<void> {
    await this.dbClient.db.transaction(async (tx) => {
      const item = await loadContentItemForTagCount(tx, contentId);
      if (item === undefined) {
        throw new Error('content_items detach tag: not found');
      }

      const deleted = await tx
        .delete(content_tags)
        .where(and(eq(content_tags.contentId, contentId), eq(content_tags.tagId, tagId)))
        .returning({ tagId: content_tags.tagId });

      if (deleted.length > 0 && countsTowardTagUsage(item.status, item.deletedAt)) {
        await adjustTagUsageCounts(tx, [tagId], -1);
      }
    });
  }
}
