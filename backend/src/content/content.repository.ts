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
  notExists,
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
import type { ContentRevisionSnapshot } from './content-revision-snapshot';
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
   * `draft`/`rejected`/`published` → `archived`. Gated in ONE atomic `UPDATE` — `WHERE …
   * AND NOT EXISTS (SELECT 1 FROM content_revisions WHERE content_id = … AND status =
   * 'in_review')` (MAJOR-2 fix, owner ruling 2026-08-30) — rather than a separate
   * pre-check `SELECT` before this call. A plain read-then-write leaves a gap between the
   * two statements where a teacher's OWN concurrent edit (`ContentService#patchContent`/
   * `upsertTranslation`/`deleteTranslation`'s `published` branch) can insert a fresh
   * `in_review` revision after the check passed but before the archive write lands,
   * stranding it under content no decide endpoint reaches again. Folding both into one
   * `UPDATE … WHERE` closes that gap: under READ COMMITTED, the `NOT EXISTS` subquery
   * reads the committed state at THIS statement's own execution — in the same round trip
   * as the write it gates, so there is no "in between" left for anything to land in.
   *
   * `undefined` on zero rows means the `NOT EXISTS` gate failed: a pending revision
   * blocked the archive (the item's own existence and `deleted_at IS NULL` were already
   * confirmed above by `loadContentItemForTagCount`, which throws first if the row is
   * gone). The caller (`ContentService#archive`) maps `undefined` to `409
   * REVISION_PENDING`. Tag-usage and `search_outbox` bookkeeping now run AFTER the gate
   * succeeds, not before — nothing to undo for an archive that never happened.
   */
  async archiveItem(contentId: string): Promise<ContentItemRow | undefined> {
    return this.dbClient.db.transaction(async (tx) => {
      const item = await loadContentItemForTagCount(tx, contentId);
      if (item === undefined) {
        throw new Error('content_items archive: not found');
      }

      const [row] = await tx
        .update(content_items)
        .set({ status: 'archived' })
        .where(
          and(
            eq(content_items.id, contentId),
            isNull(content_items.deletedAt),
            notExists(
              tx
                .select({ one: sql`1` })
                .from(content_revisions)
                .where(
                  and(
                    eq(content_revisions.contentId, contentId),
                    eq(content_revisions.status, 'in_review'),
                  ),
                ),
            ),
          ),
        )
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

  async softDeleteItem(contentId: string, deletedAt: Date): Promise<void> {
    await this.dbClient.db.transaction(async (tx) => {
      const item = await loadContentItemForTagCount(tx, contentId);
      if (item === undefined) {
        throw new Error('content_items soft delete: not found');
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
   */
  async claimPendingRevision(
    contentId: string,
    status: 'published' | 'rejected',
    executor: DbExecutor = this.dbClient.db,
  ): Promise<ContentRevisionRow | undefined> {
    const [row] = await executor
      .update(content_revisions)
      .set({ status })
      .where(
        and(eq(content_revisions.contentId, contentId), eq(content_revisions.status, 'in_review')),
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

      const keptLocales = snapshot.translations.map((tr) => tr.locale);
      if (keptLocales.length > 0) {
        await tx
          .delete(content_translations)
          .where(
            and(
              eq(content_translations.contentId, contentId),
              not(inArray(content_translations.locale, keptLocales)),
            ),
          );
      }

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
