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
import { PUBLIC_CONTENT_COVER_LABELS } from './content-public-cover';

export type ContentItemRow = typeof content_items.$inferSelect;
export type ContentTranslationRow = typeof content_translations.$inferSelect;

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

  async archiveItem(contentId: string): Promise<ContentItemRow> {
    return this.dbClient.db.transaction(async (tx) => {
      const item = await loadContentItemForTagCount(tx, contentId);
      if (item === undefined) {
        throw new Error('content_items archive: not found');
      }

      if (countsTowardTagUsage(item.status, item.deletedAt)) {
        const tagIds = await listTagIdsForContentInTx(tx, contentId);
        await adjustTagUsageCounts(tx, tagIds, -1);
      }

      const [row] = await tx
        .update(content_items)
        .set({ status: 'archived' })
        .where(and(eq(content_items.id, contentId), isNull(content_items.deletedAt)))
        .returning();
      if (!row) {
        throw new Error('content_items archive returned no row');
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
