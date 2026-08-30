import { Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, exists, ilike, inArray, isNull, lt, or, sql } from 'drizzle-orm';

import type { AccessLevel, ContentStatus, LocaleCode } from '@knowhub/contracts';

import type { DbExecutor } from '../audit/audit.repository';
import { test_translations, tests } from '../db/schema/assessment.schema';
import { content_items, content_translations } from '../db/schema/content.schema';
import type { DbClient } from '../db/client';
import { DRIZZLE } from '../db/db.constants';
import { moderation_reviews } from '../db/schema/moderation.schema';
import {
  learning_path_completions,
  learning_path_items,
  learning_path_translations,
  learning_paths,
} from '../db/schema/paths.schema';

export type LearningPathRow = typeof learning_paths.$inferSelect;
export type LearningPathTranslationRow = typeof learning_path_translations.$inferSelect;
export type LearningPathItemRow = typeof learning_path_items.$inferSelect;
export type LearningPathCompletionRow = typeof learning_path_completions.$inferSelect;

export type InsertPathInput = {
  authorId: string;
  categoryId: string;
  accessLevel: AccessLevel;
  coverMediaId: string | null;
};

export type PathTranslationInput = {
  locale: LocaleCode;
  title: string;
  slug: string;
  description: string | null;
};

export type UpdatePathPatch = {
  categoryId?: string;
  coverMediaId?: string | null;
  accessLevel?: AccessLevel;
  status?: ContentStatus;
};

export type ListPublishedPathsCursor = { publishedAt: Date; id: string };

export type ListPublishedPathsParams = {
  limit: number;
  after?: ListPublishedPathsCursor;
  categoryId?: string;
  authorId?: string;
  q?: string;
  authenticated: boolean;
};

export type PublishedPathSlugMatch = { item: LearningPathRow; matchedLocale: LocaleCode };

/** `GET /paths/mine` row's `latestReview` — mirrors `LatestTestReviewRow`
 * (assessment.repository.ts) field-for-field. */
export type LatestPathReviewRow = {
  decision: string;
  reason: string | null;
  createdAt: Date;
};

/** `GET /paths/mine` cursor — same `createdAt`/`id` pair `LibraryRepository`'s
 * `ListOwnerLibraryCursor` uses for its own owner-scoped list. */
export type ListOwnerPathsCursor = { createdAt: Date; id: string };

export type ListOwnerPathsParams = {
  ownerId: string;
  limit: number;
  after?: ListOwnerPathsCursor;
};

export type ReplacePathItemInput =
  | { itemType: 'content'; contentId: string; isRequired: boolean }
  | { itemType: 'test'; testId: string; isRequired: boolean };

export type PathItemTitleRow = { id: string; locale: LocaleCode; title: string };

@Injectable()
export class PathsRepository {
  constructor(@Inject(DRIZZLE) private readonly dbClient: DbClient) {}

  isUniqueViolation(error: unknown): boolean {
    return (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      (error as { code: string }).code === '23505'
    );
  }

  async insertPathWithTranslations(
    input: InsertPathInput,
    translations: PathTranslationInput[],
  ): Promise<LearningPathRow> {
    return this.dbClient.db.transaction(async (tx) => {
      const [row] = await tx
        .insert(learning_paths)
        .values({
          authorId: input.authorId,
          categoryId: input.categoryId,
          accessLevel: input.accessLevel,
          coverMediaId: input.coverMediaId,
          status: 'draft',
        })
        .returning();
      if (!row) {
        throw new Error('learning_paths insert returned no row');
      }

      if (translations.length > 0) {
        await tx.insert(learning_path_translations).values(
          translations.map((tr) => ({
            pathId: row.id,
            locale: tr.locale,
            title: tr.title,
            slug: tr.slug,
            description: tr.description,
          })),
        );
      }

      return row;
    });
  }

  async findPathById(
    pathId: string,
    executor: DbExecutor = this.dbClient.db,
  ): Promise<LearningPathRow | undefined> {
    const [row] = await executor
      .select()
      .from(learning_paths)
      .where(and(eq(learning_paths.id, pathId), isNull(learning_paths.deletedAt)))
      .limit(1);
    return row;
  }

  async findPublishedPathById(pathId: string): Promise<LearningPathRow | undefined> {
    const [row] = await this.dbClient.db
      .select()
      .from(learning_paths)
      .where(
        and(
          eq(learning_paths.id, pathId),
          eq(learning_paths.status, 'published'),
          isNull(learning_paths.deletedAt),
        ),
      )
      .limit(1);
    return row;
  }

  async listTranslations(pathId: string): Promise<LearningPathTranslationRow[]> {
    return this.dbClient.db
      .select()
      .from(learning_path_translations)
      .where(eq(learning_path_translations.pathId, pathId));
  }

  async listTranslationsForPathIds(pathIds: string[]): Promise<LearningPathTranslationRow[]> {
    if (pathIds.length === 0) {
      return [];
    }
    return this.dbClient.db
      .select()
      .from(learning_path_translations)
      .where(inArray(learning_path_translations.pathId, pathIds));
  }

  /**
   * One atomic write for a teacher's edit — field patch and translation upserts land in
   * the same transaction, mirroring `LibraryRepository#patchItemWithSearchOutbox` (minus
   * the search-outbox write; see `paths.service.ts`'s module-level note on why `path` has
   * no search producer yet). `patch.status` may carry the reopen-to-`draft` or
   * submit-to-`in_review` transition — the caller (`PathsService`) decides which, this
   * method just writes whatever it is given.
   */
  async patchPathWithTranslations(
    pathId: string,
    patch: UpdatePathPatch,
    translationUpserts: PathTranslationInput[],
  ): Promise<LearningPathRow> {
    return this.dbClient.db.transaction(async (tx) => {
      let row: LearningPathRow | undefined;
      if (Object.keys(patch).length > 0) {
        const [updated] = await tx
          .update(learning_paths)
          .set(patch)
          .where(and(eq(learning_paths.id, pathId), isNull(learning_paths.deletedAt)))
          .returning();
        if (!updated) {
          throw new Error('learning_paths patch update returned no row');
        }
        row = updated;
      }

      for (const tr of translationUpserts) {
        await tx
          .insert(learning_path_translations)
          .values({
            pathId,
            locale: tr.locale,
            title: tr.title,
            slug: tr.slug,
            description: tr.description,
          })
          .onConflictDoUpdate({
            target: [learning_path_translations.pathId, learning_path_translations.locale],
            set: { title: tr.title, slug: tr.slug, description: tr.description },
          });
      }

      if (row === undefined) {
        const [current] = await tx
          .select()
          .from(learning_paths)
          .where(and(eq(learning_paths.id, pathId), isNull(learning_paths.deletedAt)));
        if (!current) {
          throw new Error('learning_paths row missing after translation upsert');
        }
        row = current;
      }
      return row;
    });
  }

  private publishedVisibilityWhere(authenticated: boolean) {
    const accessWhere = authenticated
      ? inArray(learning_paths.accessLevel, ['public', 'registered'])
      : eq(learning_paths.accessLevel, 'public');
    return and(
      eq(learning_paths.status, 'published'),
      isNull(learning_paths.deletedAt),
      accessWhere,
    );
  }

  async listPublishedPublic(params: ListPublishedPathsParams): Promise<LearningPathRow[]> {
    const filters = [this.publishedVisibilityWhere(params.authenticated)];

    if (params.categoryId !== undefined) {
      filters.push(eq(learning_paths.categoryId, params.categoryId));
    }
    if (params.authorId !== undefined) {
      filters.push(eq(learning_paths.authorId, params.authorId));
    }
    if (params.q !== undefined && params.q.trim().length > 0) {
      const needle = params.q.trim().toLowerCase().replaceAll('%', '\\%').replaceAll('_', '\\_');
      filters.push(
        exists(
          this.dbClient.db
            .select({ one: sql`1` })
            .from(learning_path_translations)
            .where(
              and(
                eq(learning_path_translations.pathId, learning_paths.id),
                or(
                  ilike(learning_path_translations.title, `%${needle}%`),
                  ilike(
                    sql`coalesce(${learning_path_translations.description}, '')`,
                    `%${needle}%`,
                  ),
                ),
              ),
            ),
        ),
      );
    }

    if (params.after !== undefined) {
      const cursorFilter = or(
        lt(learning_paths.publishedAt, params.after.publishedAt),
        and(
          eq(learning_paths.publishedAt, params.after.publishedAt),
          lt(learning_paths.id, params.after.id),
        ),
      );
      if (cursorFilter !== undefined) {
        filters.push(cursorFilter);
      }
    }

    return this.dbClient.db
      .select()
      .from(learning_paths)
      .where(and(...filters))
      .orderBy(desc(learning_paths.publishedAt), desc(learning_paths.id))
      .limit(params.limit);
  }

  /**
   * `GET /paths/mine` — the caller's own paths, every status (`draft`, `in_review`,
   * `published`, `rejected`), soft-deleted excluded. Owner-scoped by the `authorId`
   * predicate, not a separate authorization check — mirrors
   * `LibraryRepository#listItemsByOwnerPaginated`'s ownership pattern for library's own
   * `GET /library/mine`.
   */
  async listPathsByOwnerPaginated(params: ListOwnerPathsParams): Promise<LearningPathRow[]> {
    const filters = [eq(learning_paths.authorId, params.ownerId), isNull(learning_paths.deletedAt)];

    if (params.after !== undefined) {
      const cursorFilter = or(
        lt(learning_paths.createdAt, params.after.createdAt),
        and(
          eq(learning_paths.createdAt, params.after.createdAt),
          lt(learning_paths.id, params.after.id),
        ),
      );
      if (cursorFilter !== undefined) {
        filters.push(cursorFilter);
      }
    }

    return this.dbClient.db
      .select()
      .from(learning_paths)
      .where(and(...filters))
      .orderBy(desc(learning_paths.createdAt), desc(learning_paths.id))
      .limit(params.limit);
  }

  /**
   * Batched `moderation_reviews` lookup for a `GET /paths/mine` page — one query for every
   * path id on the page, "latest per path" resolved in application code and tie-broken by
   * `id` when two reviews share a `created_at` (owner ruling, 2026-08-30, P7-T21b, the
   * P7-T18 stricter shape — mirrors `AssessmentRepository#findLatestReviewsForTestIds`
   * field-for-field, including its `id` tie-break, not P7-T16b's own `LibraryRepository
   * #findLatestReviews`, which lacked one). `target_type = 'path'` is part of the
   * predicate — `moderation_reviews` is a shared table across four target types and
   * `target_id` alone is not guaranteed unique across them. A path id absent from the
   * returned map has never been decided.
   */
  async findLatestReviewsForPathIds(pathIds: string[]): Promise<Map<string, LatestPathReviewRow>> {
    const result = new Map<string, LatestPathReviewRow>();
    if (pathIds.length === 0) {
      return result;
    }

    const rows = await this.dbClient.db
      .select({
        pathId: moderation_reviews.targetId,
        id: moderation_reviews.id,
        decision: moderation_reviews.decision,
        reason: moderation_reviews.reason,
        createdAt: moderation_reviews.createdAt,
      })
      .from(moderation_reviews)
      .where(
        and(
          eq(moderation_reviews.targetType, 'path'),
          inArray(moderation_reviews.targetId, pathIds),
        ),
      );

    const latestByPath = new Map<string, (typeof rows)[number]>();
    for (const row of rows) {
      const existing = latestByPath.get(row.pathId);
      if (
        existing === undefined ||
        row.createdAt > existing.createdAt ||
        (row.createdAt.getTime() === existing.createdAt.getTime() && row.id > existing.id)
      ) {
        latestByPath.set(row.pathId, row);
      }
    }
    for (const [pathId, row] of latestByPath) {
      result.set(pathId, { decision: row.decision, reason: row.reason, createdAt: row.createdAt });
    }
    return result;
  }

  /**
   * Batched `listItems` for a `GET /paths/mine` page — one `learning_path_items` query for
   * every path id on the page, ordered so a caller grouping the flat result by `pathId`
   * gets each path's own items back in `sortOrder` order, same as `listItems(pathId)`
   * would return one at a time. `PathsService#hydrateItemRows` (title hydration) is
   * already generic over an arbitrary row list, so this is the only new read the batched
   * `items` field needs.
   */
  async listItemsForPathIds(pathIds: string[]): Promise<LearningPathItemRow[]> {
    if (pathIds.length === 0) {
      return [];
    }
    return this.dbClient.db
      .select()
      .from(learning_path_items)
      .where(inArray(learning_path_items.pathId, pathIds))
      .orderBy(asc(learning_path_items.pathId), asc(learning_path_items.sortOrder));
  }

  async findPublishedBySlug(
    slug: string,
    preferredLocale: LocaleCode,
  ): Promise<PublishedPathSlugMatch | undefined> {
    const rows = await this.dbClient.db
      .select({ item: learning_paths, locale: learning_path_translations.locale })
      .from(learning_path_translations)
      .innerJoin(learning_paths, eq(learning_path_translations.pathId, learning_paths.id))
      .where(
        and(
          eq(learning_path_translations.slug, slug),
          eq(learning_paths.status, 'published'),
          isNull(learning_paths.deletedAt),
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

  async countItemsForPathIds(pathIds: string[]): Promise<Map<string, number>> {
    const result = new Map<string, number>();
    if (pathIds.length === 0) {
      return result;
    }
    const rows = await this.dbClient.db
      .select({ pathId: learning_path_items.pathId, count: sql<number>`count(*)::int` })
      .from(learning_path_items)
      .where(inArray(learning_path_items.pathId, pathIds))
      .groupBy(learning_path_items.pathId);
    for (const row of rows) {
      result.set(row.pathId, row.count);
    }
    return result;
  }

  async listItems(pathId: string): Promise<LearningPathItemRow[]> {
    return this.dbClient.db
      .select()
      .from(learning_path_items)
      .where(eq(learning_path_items.pathId, pathId))
      .orderBy(asc(learning_path_items.sortOrder));
  }

  /** `POST /paths/{id}/items/{itemId}/complete` — scoped to `pathId` so an `itemId` that
   * exists but belongs to a DIFFERENT path is `undefined` here, same as not existing at
   * all (`PathsService#completeItem` maps both to `404 NOT_FOUND`). */
  async findItemById(pathId: string, itemId: string): Promise<LearningPathItemRow | undefined> {
    const [row] = await this.dbClient.db
      .select()
      .from(learning_path_items)
      .where(and(eq(learning_path_items.id, itemId), eq(learning_path_items.pathId, pathId)))
      .limit(1);
    return row;
  }

  /**
   * Full-list replacement (delete + insert in one transaction), never an in-place
   * `sort_order` swap — `learning_path_items` carries a plain IMMEDIATE `UNIQUE
   * (path_id, sort_order)` (no `DEFERRABLE`, owner ruling 2026-08-29;
   * `04-DATA-MODEL.md` § 9), so a delete-then-reinsert is the only way a reorder commits
   * without a temporary/negative sort value. Mirrors
   * `AssessmentRepository#replaceTestPool`. `sortOrder` is the array index, never
   * client-supplied (`putPathItemsRequestSchema`'s doc comment).
   *
   * CASCADE TRAP — CLOSED (P7-T9b, `05-API.md`'s "Completions" note has the full
   * argument). The `DELETE` above cascades to `learning_path_completions.path_item_id`
   * (`ON DELETE CASCADE`, `04-DATA-MODEL.md` § 9), and this method itself is unchanged:
   * still gated to `draft`/`rejected` by `PathsService#loadOwnedEditablePath`. What closes
   * the trap is that `published` is now proven a TERMINAL `learning_paths.status` — no
   * writer anywhere transitions a path back out of it (`PathsService#patchPath`'s
   * transition guard rejects every PATCH once `status = 'published'`;
   * `ModerationRepository#transitionPath`'s `WHERE status = 'in_review'` structurally
   * cannot match an already-published row) — combined with completions only ever being
   * written against a published path's CURRENT items (`PathsRepository#completeItem`,
   * `#completePublishedTestItemsForUser`, both below). So a path this method can still run
   * against (`draft`/`rejected`) can never hold a completion row, and a path holding a
   * completion row (`published`) can never reach this method again. If a future task adds
   * an unpublish/archive transition, it must re-open this proof before shipping — see
   * `05-API.md`'s closing sentence on the same note.
   */
  async replaceItems(pathId: string, items: ReplacePathItemInput[]): Promise<void> {
    await this.dbClient.db.transaction(async (tx) => {
      await tx.delete(learning_path_items).where(eq(learning_path_items.pathId, pathId));
      if (items.length === 0) {
        return;
      }
      await tx.insert(learning_path_items).values(
        items.map((item, index) => ({
          pathId,
          sortOrder: index,
          itemType: item.itemType,
          contentId: item.itemType === 'content' ? item.contentId : null,
          testId: item.itemType === 'test' ? item.testId : null,
          isRequired: item.isRequired,
        })),
      );
    });
  }

  /** Existence check for `PUT /paths/{id}/items` — content/test rows referenced must exist. */
  async filterExistingContentIds(contentIds: string[]): Promise<Set<string>> {
    if (contentIds.length === 0) {
      return new Set();
    }
    const rows = await this.dbClient.db
      .select({ id: content_items.id })
      .from(content_items)
      .where(and(inArray(content_items.id, contentIds), isNull(content_items.deletedAt)));
    return new Set(rows.map((row) => row.id));
  }

  async filterExistingTestIds(testIds: string[]): Promise<Set<string>> {
    if (testIds.length === 0) {
      return new Set();
    }
    const rows = await this.dbClient.db
      .select({ id: tests.id })
      .from(tests)
      .where(and(inArray(tests.id, testIds), isNull(tests.deletedAt)));
    return new Set(rows.map((row) => row.id));
  }

  /** Batched title hydration for `PathItem.title` — flagged as this task's minimal reading
   * (`pathItemSchema`'s doc comment in `packages/contracts/src/learning-paths.ts`): the
   * doc names only the item's own columns, not how its display title is resolved. Picks
   * the requested locale, falling back through `uz` → `ru` → `en`, then any translation —
   * the same order `resolvePathTranslation` uses for the path's own title.
   *
   * Joins `content_items` and filters `status = 'published' AND deleted_at IS NULL` —
   * same visibility gate as `ContentRepository#findPublishedItemById`. A
   * draft/archived/soft-deleted target's title must never reach an unauthorized reader
   * through a `learning_path_items` row that outlived the target's own visibility (that
   * row can exist — `PathsService#replaceItems` only checks the id exists, not its
   * status). Titles that don't resolve here come back as `[]`; the caller
   * (`PathsService#hydrateItemRows`) already renders an unresolved item as `title: ''`,
   * so filtering here is enough to fail closed without a separate null/omit case.
   */
  async listContentTitles(contentIds: string[]): Promise<PathItemTitleRow[]> {
    if (contentIds.length === 0) {
      return [];
    }
    const rows = await this.dbClient.db
      .select({
        id: content_translations.contentId,
        locale: content_translations.locale,
        title: content_translations.title,
      })
      .from(content_translations)
      .innerJoin(content_items, eq(content_translations.contentId, content_items.id))
      .where(
        and(
          inArray(content_translations.contentId, contentIds),
          eq(content_items.status, 'published'),
          isNull(content_items.deletedAt),
        ),
      );
    return rows;
  }

  /** Same visibility gate as `listContentTitles`, joined against `tests` instead. */
  async listTestTitles(testIds: string[]): Promise<PathItemTitleRow[]> {
    if (testIds.length === 0) {
      return [];
    }
    const rows = await this.dbClient.db
      .select({
        id: test_translations.testId,
        locale: test_translations.locale,
        title: test_translations.title,
      })
      .from(test_translations)
      .innerJoin(tests, eq(test_translations.testId, tests.id))
      .where(
        and(
          inArray(test_translations.testId, testIds),
          eq(tests.status, 'published'),
          isNull(tests.deletedAt),
        ),
      );
    return rows;
  }

  async listCompletionsForUser(
    userId: string,
    pathItemIds: string[],
  ): Promise<LearningPathCompletionRow[]> {
    if (pathItemIds.length === 0) {
      return [];
    }
    return this.dbClient.db
      .select()
      .from(learning_path_completions)
      .where(
        and(
          eq(learning_path_completions.userId, userId),
          inArray(learning_path_completions.pathItemId, pathItemIds),
        ),
      );
  }

  /**
   * `POST /paths/{id}/items/{itemId}/complete` — the explicit `content`-item writer.
   * Idempotent on `learning_path_completions`' own PK `(user_id, path_item_id)`: an
   * `INSERT ... ON CONFLICT DO NOTHING` that inserted nothing means the row already
   * existed, so the caller's replay reads it back rather than getting a second row or an
   * error. Mirrors `BadgesRepository#awardBadge`'s identical insert-then-read-back shape.
   */
  async completeItem(userId: string, pathItemId: string): Promise<LearningPathCompletionRow> {
    const inserted = await this.dbClient.db
      .insert(learning_path_completions)
      .values({ userId, pathItemId })
      .onConflictDoNothing({
        target: [learning_path_completions.userId, learning_path_completions.pathItemId],
      })
      .returning();
    const insertedRow = inserted[0];
    if (insertedRow) {
      return insertedRow;
    }

    const [existingRow] = await this.dbClient.db
      .select()
      .from(learning_path_completions)
      .where(
        and(
          eq(learning_path_completions.userId, userId),
          eq(learning_path_completions.pathItemId, pathItemId),
        ),
      )
      .limit(1);
    if (existingRow === undefined) {
      // Only reachable under a concurrent DELETE of this exact row — nothing in this
      // codebase ever deletes a `learning_path_completions` row directly (only the
      // `learning_path_items`/`learning_paths` cascade does, and the CASCADE TRAP comment
      // on `replaceItems` above proves that cannot race a live completion). Mirrors
      // `BadgesRepository#awardBadge`'s identical guard for the identical shape.
      throw new Error('learning_path_completions: insert conflicted but no row found');
    }
    return existingRow;
  }

  /**
   * `AttemptsPostGradingService`'s automatic `test`-item writer (`05-API.md`'s
   * "Completions" note) — called strictly after a grading transaction commits, never from
   * inside it (same posture as badge evaluation). Finds every `learning_path_items` row,
   * across every PUBLISHED path, that targets `testId`, and completes each one for
   * `userId` in a single idempotent bulk insert — `ON CONFLICT DO NOTHING` on the same PK
   * `completeItem` uses, so a replay (the sweep re-grading an attempt this call already
   * ran for, or two published paths sharing the same test) never double-inserts or errors.
   * No return value: the caller (`AttemptsPostGradingService`) does not need the rows,
   * only that the write happened — same "guarded, collect-never-throw" shape as every
   * other post-grading step.
   */
  async completePublishedTestItemsForUser(userId: string, testId: string): Promise<void> {
    const items = await this.dbClient.db
      .select({ id: learning_path_items.id })
      .from(learning_path_items)
      .innerJoin(learning_paths, eq(learning_paths.id, learning_path_items.pathId))
      .where(
        and(
          eq(learning_path_items.testId, testId),
          eq(learning_path_items.itemType, 'test'),
          eq(learning_paths.status, 'published'),
          isNull(learning_paths.deletedAt),
        ),
      );
    if (items.length === 0) {
      return;
    }

    await this.dbClient.db
      .insert(learning_path_completions)
      .values(items.map((item) => ({ userId, pathItemId: item.id })))
      .onConflictDoNothing({
        target: [learning_path_completions.userId, learning_path_completions.pathItemId],
      });
  }
}
