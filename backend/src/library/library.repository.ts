import { Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, exists, ilike, inArray, isNull, lt, or, sql } from 'drizzle-orm';

import type { ContentStatus, LibraryItemType, LocaleCode } from '@knowhub/contracts';

import type { DbExecutor } from '../audit/audit.repository';
import type { DbClient } from '../db/client';
import { DRIZZLE } from '../db/db.constants';
import { library_item_translations, library_items } from '../db/schema/library.schema';
import { moderation_reviews } from '../db/schema/moderation.schema';
import { SearchOutboxWriter } from '../search/search-outbox.writer';
import type { DbTransaction } from '../search/search-outbox.types';

export type LibraryItemRow = typeof library_items.$inferSelect;
export type LibraryTranslationRow = typeof library_item_translations.$inferSelect;

/** `GET /library/mine` row's `latestReview` — mirrors `LatestContentReviewRow` (content.repository.ts). */
export type LatestLibraryReviewRow = {
  decision: string;
  reason: string | null;
  createdAt: Date;
};

export type InsertLibraryItemInput = {
  submittedBy: string;
  categoryId: string;
  itemType: LibraryItemType;
  url: string;
  urlHash: string;
  sourceName?: string | null;
  authorName?: string | null;
  publishedYear?: number | null;
  contentLocale?: LocaleCode | null;
  status: ContentStatus;
};

export type LibraryTranslationInput = {
  locale: LocaleCode;
  title: string;
  description: string;
};

export type UpdateLibraryItemPatch = {
  categoryId?: string;
  itemType?: LibraryItemType;
  url?: string;
  urlHash?: string;
  sourceName?: string | null;
  authorName?: string | null;
  publishedYear?: number | null;
  contentLocale?: LocaleCode | null;
  status?: ContentStatus;
  deletedAt?: Date | null;
};

export type ListPublishedLibraryCursor = {
  createdAt: Date;
  id: string;
};

export type ListPublishedLibraryParams = {
  limit: number;
  after?: ListPublishedLibraryCursor;
  itemType?: LibraryItemType;
  categoryId?: string;
  contentLocale?: LocaleCode;
  q?: string;
};

/** `GET /library/mine` cursor — same `createdAt`/`id` pair as the public list's cursor. */
export type ListOwnerLibraryCursor = ListPublishedLibraryCursor;

export type ListOwnerLibraryParams = {
  ownerId: string;
  limit: number;
  after?: ListOwnerLibraryCursor;
};

@Injectable()
export class LibraryRepository {
  constructor(
    @Inject(DRIZZLE) private readonly dbClient: DbClient,
    private readonly searchOutbox: SearchOutboxWriter,
  ) {}

  isUrlHashUniqueViolation(error: unknown): boolean {
    const candidates: unknown[] = [error];
    if (typeof error === 'object' && error !== null && 'cause' in error) {
      candidates.push((error as { cause: unknown }).cause);
    }
    for (const candidate of candidates) {
      if (
        typeof candidate === 'object' &&
        candidate !== null &&
        'code' in candidate &&
        (candidate as { code: string }).code === '23505'
      ) {
        const constraint = (candidate as { constraint?: string }).constraint;
        if (constraint === undefined || constraint === 'library_url_unique') {
          return true;
        }
      }
    }
    return false;
  }

  async insertItemWithTranslations(
    item: InsertLibraryItemInput,
    translations: LibraryTranslationInput[],
  ): Promise<LibraryItemRow> {
    return this.dbClient.db.transaction(async (tx) => {
      const [row] = await tx
        .insert(library_items)
        .values({
          submittedBy: item.submittedBy,
          categoryId: item.categoryId,
          itemType: item.itemType,
          url: item.url,
          urlHash: item.urlHash,
          sourceName: item.sourceName ?? null,
          authorName: item.authorName ?? null,
          publishedYear: item.publishedYear ?? null,
          contentLocale: item.contentLocale ?? null,
          status: item.status,
        })
        .returning();
      if (!row) {
        throw new Error('library_items insert returned no row');
      }

      if (translations.length > 0) {
        await tx.insert(library_item_translations).values(
          translations.map((tr) => ({
            libraryItemId: row.id,
            locale: tr.locale,
            title: tr.title,
            description: tr.description,
          })),
        );
      }

      return row;
    });
  }

  async findItemById(libraryItemId: string): Promise<LibraryItemRow | undefined> {
    const [row] = await this.dbClient.db
      .select()
      .from(library_items)
      .where(and(eq(library_items.id, libraryItemId), isNull(library_items.deletedAt)))
      .limit(1);
    return row;
  }

  async findPublishedItemById(libraryItemId: string): Promise<LibraryItemRow | undefined> {
    const [row] = await this.dbClient.db
      .select()
      .from(library_items)
      .where(
        and(
          eq(library_items.id, libraryItemId),
          eq(library_items.status, 'published'),
          isNull(library_items.deletedAt),
        ),
      )
      .limit(1);
    return row;
  }

  async listTranslations(libraryItemId: string): Promise<LibraryTranslationRow[]> {
    return this.dbClient.db
      .select()
      .from(library_item_translations)
      .where(eq(library_item_translations.libraryItemId, libraryItemId));
  }

  async listTranslationsForItemIds(libraryItemIds: string[]): Promise<LibraryTranslationRow[]> {
    if (libraryItemIds.length === 0) {
      return [];
    }
    return this.dbClient.db
      .select()
      .from(library_item_translations)
      .where(inArray(library_item_translations.libraryItemId, libraryItemIds));
  }

  async listPublishedPublic(params: ListPublishedLibraryParams): Promise<LibraryItemRow[]> {
    const whereParts = [eq(library_items.status, 'published'), isNull(library_items.deletedAt)];

    if (params.itemType !== undefined) {
      whereParts.push(eq(library_items.itemType, params.itemType));
    }
    if (params.categoryId !== undefined) {
      whereParts.push(eq(library_items.categoryId, params.categoryId));
    }
    if (params.contentLocale !== undefined) {
      whereParts.push(eq(library_items.contentLocale, params.contentLocale));
    }
    if (params.q !== undefined && params.q.trim().length > 0) {
      const needle = params.q.trim().toLowerCase().replaceAll('%', '\\%').replaceAll('_', '\\_');
      whereParts.push(
        exists(
          this.dbClient.db
            .select({ one: sql`1` })
            .from(library_item_translations)
            .where(
              and(
                eq(library_item_translations.libraryItemId, library_items.id),
                or(
                  ilike(library_item_translations.titleNorm, `%${needle}%`),
                  ilike(sql`lower(${library_item_translations.description})`, `%${needle}%`),
                ),
              ),
            ),
        ),
      );
    }

    if (params.after !== undefined) {
      const cursorFilter = or(
        lt(library_items.createdAt, params.after.createdAt),
        and(
          eq(library_items.createdAt, params.after.createdAt),
          lt(library_items.id, params.after.id),
        ),
      );
      if (cursorFilter !== undefined) {
        whereParts.push(cursorFilter);
      }
    }

    return this.dbClient.db
      .select()
      .from(library_items)
      .where(and(...whereParts))
      .orderBy(desc(library_items.createdAt), desc(library_items.id))
      .limit(params.limit);
  }

  /**
   * `GET /library/mine` — the caller's own submissions, every status (`in_review`,
   * `published`, `rejected`, `archived`), soft-deleted excluded. Owner-scoped by the
   * `submittedBy` predicate, not a separate authorization check — mirrors
   * `ContentRepository.listItemsByAuthorPaginated`'s ownership pattern for content's own
   * `GET /content/mine`.
   */
  async listItemsByOwnerPaginated(params: ListOwnerLibraryParams): Promise<LibraryItemRow[]> {
    const whereParts = [
      eq(library_items.submittedBy, params.ownerId),
      isNull(library_items.deletedAt),
    ];

    if (params.after !== undefined) {
      const cursorFilter = or(
        lt(library_items.createdAt, params.after.createdAt),
        and(
          eq(library_items.createdAt, params.after.createdAt),
          lt(library_items.id, params.after.id),
        ),
      );
      if (cursorFilter !== undefined) {
        whereParts.push(cursorFilter);
      }
    }

    return this.dbClient.db
      .select()
      .from(library_items)
      .where(and(...whereParts))
      .orderBy(desc(library_items.createdAt), desc(library_items.id))
      .limit(params.limit);
  }

  /**
   * `GET /library/mine`'s `latestReview` — the most recent `moderation_reviews` decision
   * per `library_item_id`, batched over one page's ids in a single query (never N+1).
   * Mirrors `ModerationRepository#findLatestReviewRevisionNos`'s in-memory "keep the row
   * with the latest `createdAt`" reduction — `target_type = 'library_item'` is part of the
   * predicate for the same reason that method's own doc comment gives: `moderation_reviews`
   * is one shared table across four target types, and `target_id` alone is not a
   * guaranteed-unique key across them. Absent entirely from the returned map for an item
   * never yet decided — the caller maps that to `null`.
   */
  async findLatestReviews(libraryItemIds: string[]): Promise<Map<string, LatestLibraryReviewRow>> {
    const result = new Map<string, LatestLibraryReviewRow>();
    if (libraryItemIds.length === 0) {
      return result;
    }

    const rows = await this.dbClient.db
      .select({
        targetId: moderation_reviews.targetId,
        decision: moderation_reviews.decision,
        reason: moderation_reviews.reason,
        createdAt: moderation_reviews.createdAt,
      })
      .from(moderation_reviews)
      .where(
        and(
          eq(moderation_reviews.targetType, 'library_item'),
          inArray(moderation_reviews.targetId, libraryItemIds),
        ),
      );

    for (const row of rows) {
      const existing = result.get(row.targetId);
      if (existing === undefined || row.createdAt > existing.createdAt) {
        result.set(row.targetId, {
          decision: row.decision,
          reason: row.reason,
          createdAt: row.createdAt,
        });
      }
    }
    return result;
  }

  private async enqueueLibraryItemSearchChange(
    tx: DbTransaction,
    libraryItemId: string,
    prior: LibraryItemRow,
    next: LibraryItemRow,
    patch: UpdateLibraryItemPatch,
  ): Promise<void> {
    const wasPublished = prior.status === 'published';
    const isPublished = next.status === 'published';

    if (!wasPublished && isPublished) {
      await this.searchOutbox.enqueue(tx, {
        entity: 'library',
        entityId: libraryItemId,
        locale: null,
        op: 'upsert',
      });
      return;
    }
    if (wasPublished && !isPublished) {
      await this.searchOutbox.enqueue(tx, {
        entity: 'library',
        entityId: libraryItemId,
        locale: null,
        op: 'delete',
      });
      return;
    }
    if (!isPublished) {
      return;
    }

    const metadataTouched =
      patch.categoryId !== undefined ||
      patch.itemType !== undefined ||
      patch.url !== undefined ||
      patch.urlHash !== undefined ||
      patch.sourceName !== undefined ||
      patch.authorName !== undefined ||
      patch.publishedYear !== undefined ||
      patch.contentLocale !== undefined;
    if (metadataTouched) {
      await this.searchOutbox.enqueue(tx, {
        entity: 'library',
        entityId: libraryItemId,
        locale: null,
        op: 'upsert',
      });
    }
  }

  /**
   * `in_review` → `published`/`rejected`, gated by `status = 'in_review'` in the `WHERE`
   * clause — the atomic concurrency guard for moderation's decide() (see
   * `ModerationService`'s own comment); mirrors `ContentRepository.publishItem`/
   * `rejectItem`. A losing concurrent decision matches zero rows and gets `undefined`
   * back; the caller maps that to `ALREADY_DECIDED`. Deliberately separate from
   * `patchItemWithSearchOutbox` below, which serves the author's own PATCH (no status
   * race to guard — the caller there already owns the row) and must not gain an
   * unconditional `status = 'in_review'` predicate that would break edits to items in
   * any other status. `executor` defaults to the top-level `db` — `ModerationService
   * #decide()` passes its own open transaction so this joins the same atomic unit as the
   * `moderation_reviews` insert (owner ruling, 2026-08-29).
   */
  async transitionFromInReview(
    libraryItemId: string,
    nextStatus: Extract<ContentStatus, 'published' | 'rejected'>,
    executor: DbExecutor = this.dbClient.db,
  ): Promise<LibraryItemRow | undefined> {
    return executor.transaction(async (tx) => {
      const [row] = await tx
        .update(library_items)
        .set({ status: nextStatus })
        .where(
          and(
            eq(library_items.id, libraryItemId),
            eq(library_items.status, 'in_review'),
            isNull(library_items.deletedAt),
          ),
        )
        .returning();
      if (!row) {
        return undefined;
      }

      // The predicate guarantees the prior status was `in_review`, which is never
      // `published` — so only the publish direction can ever need a search-outbox write
      // (mirrors `enqueueLibraryItemSearchChange`'s `!wasPublished && isPublished` branch).
      if (nextStatus === 'published') {
        await this.searchOutbox.enqueue(tx, {
          entity: 'library',
          entityId: libraryItemId,
          locale: null,
          op: 'upsert',
        });
      }

      return row;
    });
  }

  async patchItemWithSearchOutbox(
    prior: LibraryItemRow,
    patch: UpdateLibraryItemPatch,
    translationUpdates: LibraryTranslationInput[],
  ): Promise<LibraryItemRow> {
    return this.dbClient.db.transaction(async (tx) => {
      let row = prior;
      if (Object.keys(patch).length > 0) {
        const [updated] = await tx
          .update(library_items)
          .set(patch)
          .where(and(eq(library_items.id, prior.id), isNull(library_items.deletedAt)))
          .returning();
        if (!updated) {
          throw new Error('library_items patch update returned no row');
        }
        row = updated;
        await this.enqueueLibraryItemSearchChange(tx, prior.id, prior, row, patch);
      }

      const isPublished = row.status === 'published';
      for (const tr of translationUpdates) {
        await tx
          .insert(library_item_translations)
          .values({
            libraryItemId: prior.id,
            locale: tr.locale,
            title: tr.title,
            description: tr.description,
          })
          .onConflictDoUpdate({
            target: [library_item_translations.libraryItemId, library_item_translations.locale],
            set: {
              title: tr.title,
              description: tr.description,
            },
          });
        if (isPublished) {
          await this.searchOutbox.enqueue(tx, {
            entity: 'library',
            entityId: prior.id,
            locale: tr.locale,
            op: 'upsert',
          });
        }
      }

      return row;
    });
  }

  async softDeleteWithSearchOutbox(prior: LibraryItemRow): Promise<void> {
    await this.dbClient.db.transaction(async (tx) => {
      const [row] = await tx
        .update(library_items)
        .set({ deletedAt: new Date() })
        .where(and(eq(library_items.id, prior.id), isNull(library_items.deletedAt)))
        .returning();
      if (!row) {
        throw new Error('library_items soft-delete update returned no row');
      }
      if (prior.status === 'published') {
        await this.searchOutbox.enqueue(tx, {
          entity: 'library',
          entityId: prior.id,
          locale: null,
          op: 'delete',
        });
      }
    });
  }

  /** Non-deleted items due for reachability refresh (oldest / never-checked first). */
  async listItemsForLinkCheck(limit: number): Promise<{ id: string; url: string }[]> {
    return this.dbClient.db
      .select({ id: library_items.id, url: library_items.url })
      .from(library_items)
      .where(isNull(library_items.deletedAt))
      .orderBy(sql`${library_items.lastCheckedAt} asc nulls first`, asc(library_items.id))
      .limit(limit);
  }

  async setLinkCheckResult(
    libraryItemId: string,
    isReachable: boolean,
    lastCheckedAt: Date,
  ): Promise<void> {
    await this.dbClient.db
      .update(library_items)
      .set({ isReachable, lastCheckedAt })
      .where(and(eq(library_items.id, libraryItemId), isNull(library_items.deletedAt)));
  }
}
