import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, inArray, isNull, lt, or } from 'drizzle-orm';

import type {
  ContentStatus,
  LocaleCode,
  ModerationDecision,
  ModerationTargetType,
} from '@knowhub/contracts';

import type { DbExecutor } from '../audit/audit.repository';
import type { DbClient } from '../db/client';
import { DRIZZLE } from '../db/db.constants';
import { auth_user } from '../db/schema/auth.schema';
import {
  content_items,
  content_revisions,
  content_translations,
} from '../db/schema/content.schema';
import { library_item_translations, library_items } from '../db/schema/library.schema';
import { tests, test_translations } from '../db/schema/assessment.schema';
import { learning_path_translations, learning_paths } from '../db/schema/paths.schema';
import { moderation_reviews } from '../db/schema/moderation.schema';

export type ModerationReviewRow = typeof moderation_reviews.$inferSelect;

/**
 * One `GET /moderation/queue` candidate row, already resolved to the shared shape the
 * four unified tables map onto (`packages/contracts/src/moderation.ts`'s
 * `moderationQueueItemSchema` JSDoc). `submittedAt` is `updated_at` for `content`/
 * `library_item`/`test` — the closest analog the JSDoc names — and `created_at` for
 * `path`, which has no `updated_at` column at all (`04-DATA-MODEL.md` § 9); flagged in
 * the T4a report since the contract's JSDoc does not call this case out.
 */
export type ModerationCandidate = {
  targetType: ModerationTargetType;
  targetId: string;
  title: string;
  locale: LocaleCode;
  authorId: string;
  submittedAt: Date;
};

export type ModerationCursor = { updatedAt: Date; id: string };

export type ModerationTargetMeta = { status: ContentStatus; authorId: string };

export type InsertModerationReviewInput = {
  targetType: ModerationTargetType;
  targetId: string;
  revisionNo: number | null;
  reviewerId: string;
  decision: ModerationDecision;
  reason: string | null;
};

/**
 * `library_items` (no `original_locale` column — every title is just "a translation",
 * none marked canonical) and `learning_paths` (no locale-anchoring column at all) both
 * need a deterministic "which translation is THE title" pick with no `original_locale`
 * to join on. Mirrors `library/library-locale.ts`'s `resolveLibraryTranslation` fallback
 * order (`uz` → `ru` → `en`) without importing it — that function's first branch is a
 * viewer's `Accept-Language` preference, a concept that does not apply here (a moderator
 * reviews the item as authored, not as it would render for a reader, same rule the
 * contract states for `content`/`test`). `preferred` stands in for `library_items
   .content_locale` when present; `path` has no such column, so it is always `null` there.
 */
const LOCALE_FALLBACK_ORDER: LocaleCode[] = ['uz', 'ru', 'en'];

function pickTitle(
  translations: { locale: LocaleCode; title: string }[],
  preferred: LocaleCode | null,
): { locale: LocaleCode; title: string } | undefined {
  if (preferred !== null) {
    const hit = translations.find((tr) => tr.locale === preferred);
    if (hit !== undefined) {
      return hit;
    }
  }
  for (const locale of LOCALE_FALLBACK_ORDER) {
    const hit = translations.find((tr) => tr.locale === locale);
    if (hit !== undefined) {
      return hit;
    }
  }
  return translations[0];
}

/**
 * `personSummarySchema.displayName` (`05-API.md` § Moderation "Person summaries",
 * owner ruling 2026-09-13) — `auth_user.name` is `NOT NULL` but carries no non-blank
 * CHECK, so an empty or whitespace-only name falls back to the LOCAL PART of
 * `auth_user.email` (the substring before `@`) rather than surfacing a blank
 * `displayName`, which `personSummarySchema`'s own `z.string().min(1)` would reject.
 * Duplicated verbatim in `TeacherApplicationsRepository` (module-local repositories, the
 * same convention `CertificatesRepository`/`LeaderboardReadRepository` already follow for
 * their own `displayName` reads) — not shared, so keep any future change to this rule in
 * sync across both call sites.
 */
function resolveDisplayName(name: string, email: string): string {
  const trimmed = name.trim();
  if (trimmed.length > 0) {
    return trimmed;
  }
  const at = email.indexOf('@');
  return at === -1 ? email : email.slice(0, at);
}

@Injectable()
export class ModerationRepository {
  constructor(@Inject(DRIZZLE) private readonly dbClient: DbClient) {}

  /**
   * `limit` candidates for one target type, already cursor-filtered and sorted
   * `submittedAt DESC, targetId DESC` — the same per-table shape `GET /moderation/queue`
   * merges across all requested types. Callers that merge several of these lists rely on
   * plain `<`/`>` string comparison of `targetId` reproducing this exact tie-break
   * (`moderation.service.ts` — Postgres compares `uuid` byte-for-byte, which agrees with
   * lexicographic comparison of the canonical lowercase-hyphenated text form node-postgres
   * returns, so JS string comparison — never `.localeCompare()`, which is locale-aware and
   * would NOT agree — reproduces the same order).
   */
  async fetchCandidates(
    targetType: ModerationTargetType,
    limit: number,
    after?: ModerationCursor,
  ): Promise<ModerationCandidate[]> {
    switch (targetType) {
      case 'content':
        return this.fetchContentCandidates(limit, after);
      case 'library_item':
        return this.fetchLibraryCandidates(limit, after);
      case 'test':
        return this.fetchTestCandidates(limit, after);
      case 'path':
        return this.fetchPathCandidates(limit, after);
    }
  }

  /**
   * `content`'s candidate set is a union of two disjoint cases (a `content_items` row can
   * only ever match one of them, since `status` is a single column):
   * `fetchContentInReviewCandidates` (a first-time submission, unchanged) and
   * `fetchContentPublishedEditCandidates` (`03-ARCHITECTURE.md` § 2 — a published item
   * with a pending edit revision, `content_items.status` itself never leaves `published`
   * for that case). Each sub-fetch is asked for the full `limit` (already inflated by 1 by
   * `ModerationService#getQueue`'s caller) rather than a further-divided share, because
   * the true top-`limit` merged result could come entirely from either side.
   */
  private async fetchContentCandidates(
    limit: number,
    after?: ModerationCursor,
  ): Promise<ModerationCandidate[]> {
    const [inReview, publishedEdits] = await Promise.all([
      this.fetchContentInReviewCandidates(limit, after),
      this.fetchContentPublishedEditCandidates(limit, after),
    ]);

    const merged = [...inReview, ...publishedEdits];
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
    return merged.slice(0, limit);
  }

  private async fetchContentInReviewCandidates(
    limit: number,
    after?: ModerationCursor,
  ): Promise<ModerationCandidate[]> {
    const conditions = [eq(content_items.status, 'in_review'), isNull(content_items.deletedAt)];
    if (after !== undefined) {
      const cursorFilter = or(
        lt(content_items.updatedAt, after.updatedAt),
        and(eq(content_items.updatedAt, after.updatedAt), lt(content_items.id, after.id)),
      );
      if (cursorFilter !== undefined) {
        conditions.push(cursorFilter);
      }
    }

    const rows = await this.dbClient.db
      .select({
        id: content_items.id,
        authorId: content_items.authorId,
        updatedAt: content_items.updatedAt,
        originalLocale: content_items.originalLocale,
        title: content_translations.title,
      })
      .from(content_items)
      .leftJoin(
        content_translations,
        and(
          eq(content_translations.contentId, content_items.id),
          eq(content_translations.locale, content_items.originalLocale),
        ),
      )
      .where(and(...conditions))
      .orderBy(desc(content_items.updatedAt), desc(content_items.id))
      .limit(limit);

    return rows.map((row) => ({
      targetType: 'content' as const,
      targetId: row.id,
      title: row.title ?? '',
      locale: row.originalLocale,
      authorId: row.authorId,
      submittedAt: row.updatedAt,
    }));
  }

  /**
   * The other half of `content`'s candidate set: `published` items with a pending
   * published-edit revision (`03-ARCHITECTURE.md` § 2 — `ContentService#patchContent`/
   * `upsertTranslation`/`deleteTranslation` stage the edit into `content_revisions`
   * instead of touching `content_items`, so the live row's own `status` never leaves
   * `published` for this path). `submittedAt` is the revision's `created_at`, not
   * `content_items.updated_at` (`fetchContentInReviewCandidates` above uses that) — the
   * live row is never written by this path, so its `updated_at` would not move when the
   * edit was staged. The inner join implicitly assumes at most one `in_review` revision
   * per content item, which `ContentRepository#upsertPendingRevisionSnapshot` maintains by
   * construction (reuses the existing pending row rather than stacking a second one); a
   * violation of that (e.g. a lost get-or-create race) would surface as a duplicate
   * `targetId` here rather than a query error.
   */
  private async fetchContentPublishedEditCandidates(
    limit: number,
    after?: ModerationCursor,
  ): Promise<ModerationCandidate[]> {
    const conditions = [eq(content_items.status, 'published'), isNull(content_items.deletedAt)];
    if (after !== undefined) {
      const cursorFilter = or(
        lt(content_revisions.createdAt, after.updatedAt),
        and(eq(content_revisions.createdAt, after.updatedAt), lt(content_items.id, after.id)),
      );
      if (cursorFilter !== undefined) {
        conditions.push(cursorFilter);
      }
    }

    const rows = await this.dbClient.db
      .select({
        id: content_items.id,
        authorId: content_items.authorId,
        submittedAt: content_revisions.createdAt,
        originalLocale: content_items.originalLocale,
        title: content_translations.title,
      })
      .from(content_items)
      .innerJoin(
        content_revisions,
        and(
          eq(content_revisions.contentId, content_items.id),
          eq(content_revisions.status, 'in_review'),
        ),
      )
      .leftJoin(
        content_translations,
        and(
          eq(content_translations.contentId, content_items.id),
          eq(content_translations.locale, content_items.originalLocale),
        ),
      )
      .where(and(...conditions))
      .orderBy(desc(content_revisions.createdAt), desc(content_items.id))
      .limit(limit);

    return rows.map((row) => ({
      targetType: 'content' as const,
      targetId: row.id,
      title: row.title ?? '',
      locale: row.originalLocale,
      authorId: row.authorId,
      submittedAt: row.submittedAt,
    }));
  }

  private async fetchTestCandidates(
    limit: number,
    after?: ModerationCursor,
  ): Promise<ModerationCandidate[]> {
    const conditions = [eq(tests.status, 'in_review'), isNull(tests.deletedAt)];
    if (after !== undefined) {
      const cursorFilter = or(
        lt(tests.updatedAt, after.updatedAt),
        and(eq(tests.updatedAt, after.updatedAt), lt(tests.id, after.id)),
      );
      if (cursorFilter !== undefined) {
        conditions.push(cursorFilter);
      }
    }

    const rows = await this.dbClient.db
      .select({
        id: tests.id,
        authorId: tests.authorId,
        updatedAt: tests.updatedAt,
        originalLocale: tests.originalLocale,
        title: test_translations.title,
      })
      .from(tests)
      .leftJoin(
        test_translations,
        and(
          eq(test_translations.testId, tests.id),
          eq(test_translations.locale, tests.originalLocale),
        ),
      )
      .where(and(...conditions))
      .orderBy(desc(tests.updatedAt), desc(tests.id))
      .limit(limit);

    return rows.map((row) => ({
      targetType: 'test' as const,
      targetId: row.id,
      title: row.title ?? '',
      locale: row.originalLocale,
      authorId: row.authorId,
      submittedAt: row.updatedAt,
    }));
  }

  private async fetchLibraryCandidates(
    limit: number,
    after?: ModerationCursor,
  ): Promise<ModerationCandidate[]> {
    const conditions = [eq(library_items.status, 'in_review'), isNull(library_items.deletedAt)];
    if (after !== undefined) {
      const cursorFilter = or(
        lt(library_items.updatedAt, after.updatedAt),
        and(eq(library_items.updatedAt, after.updatedAt), lt(library_items.id, after.id)),
      );
      if (cursorFilter !== undefined) {
        conditions.push(cursorFilter);
      }
    }

    const rows = await this.dbClient.db
      .select({
        id: library_items.id,
        authorId: library_items.submittedBy,
        updatedAt: library_items.updatedAt,
        contentLocale: library_items.contentLocale,
      })
      .from(library_items)
      .where(and(...conditions))
      .orderBy(desc(library_items.updatedAt), desc(library_items.id))
      .limit(limit);

    if (rows.length === 0) {
      return [];
    }

    const ids = rows.map((row) => row.id);
    const translationRows = await this.dbClient.db
      .select({
        libraryItemId: library_item_translations.libraryItemId,
        locale: library_item_translations.locale,
        title: library_item_translations.title,
      })
      .from(library_item_translations)
      .where(inArray(library_item_translations.libraryItemId, ids));

    const byItem = new Map<string, { locale: LocaleCode; title: string }[]>();
    for (const tr of translationRows) {
      const list = byItem.get(tr.libraryItemId) ?? [];
      list.push({ locale: tr.locale, title: tr.title });
      byItem.set(tr.libraryItemId, list);
    }

    return rows.map((row) => {
      const picked = pickTitle(byItem.get(row.id) ?? [], row.contentLocale);
      return {
        targetType: 'library_item' as const,
        targetId: row.id,
        title: picked?.title ?? '',
        locale: picked?.locale ?? row.contentLocale ?? 'uz',
        authorId: row.authorId,
        submittedAt: row.updatedAt,
      };
    });
  }

  private async fetchPathCandidates(
    limit: number,
    after?: ModerationCursor,
  ): Promise<ModerationCandidate[]> {
    const conditions = [eq(learning_paths.status, 'in_review'), isNull(learning_paths.deletedAt)];
    if (after !== undefined) {
      // `after.updatedAt` is `ModerationCursor`'s shared field name across all four target
      // types — for `path` it never held an `updated_at` value in the first place (see the
      // class-level JSDoc above): it is the cursor's `submittedAt`, which this repository
      // maps from `created_at`. Compared here against `learning_paths.createdAt`, not a
      // real "updated" timestamp, despite the field's name.
      const cursorFilter = or(
        lt(learning_paths.createdAt, after.updatedAt),
        and(eq(learning_paths.createdAt, after.updatedAt), lt(learning_paths.id, after.id)),
      );
      if (cursorFilter !== undefined) {
        conditions.push(cursorFilter);
      }
    }

    const rows = await this.dbClient.db
      .select({
        id: learning_paths.id,
        authorId: learning_paths.authorId,
        createdAt: learning_paths.createdAt,
      })
      .from(learning_paths)
      .where(and(...conditions))
      .orderBy(desc(learning_paths.createdAt), desc(learning_paths.id))
      .limit(limit);

    if (rows.length === 0) {
      return [];
    }

    const ids = rows.map((row) => row.id);
    const translationRows = await this.dbClient.db
      .select({
        pathId: learning_path_translations.pathId,
        locale: learning_path_translations.locale,
        title: learning_path_translations.title,
      })
      .from(learning_path_translations)
      .where(inArray(learning_path_translations.pathId, ids));

    const byItem = new Map<string, { locale: LocaleCode; title: string }[]>();
    for (const tr of translationRows) {
      const list = byItem.get(tr.pathId) ?? [];
      list.push({ locale: tr.locale, title: tr.title });
      byItem.set(tr.pathId, list);
    }

    return rows.map((row) => {
      const picked = pickTitle(byItem.get(row.id) ?? [], null);
      return {
        targetType: 'path' as const,
        targetId: row.id,
        title: picked?.title ?? '',
        locale: picked?.locale ?? 'uz',
        authorId: row.authorId,
        submittedAt: row.createdAt,
      };
    });
  }

  /**
   * Current status + author for the pre-decision guard — `undefined` if not found.
   *
   * `content`'s branch reports a VIRTUAL `in_review` when the row is actually `published`
   * but has a pending published-edit revision (`03-ARCHITECTURE.md` § 2 — `content_items
   * .status` itself never leaves `published` for that path, `ContentService#publish`/
   * `reject`'s own `row.status === 'published'` branch is what actually acts on it). This
   * is purely to satisfy `ModerationService#decide()`'s single generic
   * `target.status !== 'in_review'` gate — it is a fast-path pre-check only, same caveat
   * as this method's own class-level callers already document; it is never the real DB
   * value and nothing else reads this field.
   */
  async loadTargetMeta(
    targetType: ModerationTargetType,
    targetId: string,
  ): Promise<ModerationTargetMeta | undefined> {
    switch (targetType) {
      case 'content': {
        const [row] = await this.dbClient.db
          .select({ status: content_items.status, authorId: content_items.authorId })
          .from(content_items)
          .where(and(eq(content_items.id, targetId), isNull(content_items.deletedAt)))
          .limit(1);
        if (row === undefined) {
          return undefined;
        }
        if (row.status === 'published') {
          const [pending] = await this.dbClient.db
            .select({ id: content_revisions.id })
            .from(content_revisions)
            .where(
              and(
                eq(content_revisions.contentId, targetId),
                eq(content_revisions.status, 'in_review'),
              ),
            )
            .limit(1);
          if (pending !== undefined) {
            return { status: 'in_review', authorId: row.authorId };
          }
        }
        return row;
      }
      case 'library_item': {
        const [row] = await this.dbClient.db
          .select({ status: library_items.status, authorId: library_items.submittedBy })
          .from(library_items)
          .where(and(eq(library_items.id, targetId), isNull(library_items.deletedAt)))
          .limit(1);
        return row;
      }
      case 'test': {
        const [row] = await this.dbClient.db
          .select({ status: tests.status, authorId: tests.authorId })
          .from(tests)
          .where(and(eq(tests.id, targetId), isNull(tests.deletedAt)))
          .limit(1);
        return row;
      }
      case 'path': {
        const [row] = await this.dbClient.db
          .select({ status: learning_paths.status, authorId: learning_paths.authorId })
          .from(learning_paths)
          .where(and(eq(learning_paths.id, targetId), isNull(learning_paths.deletedAt)))
          .limit(1);
        return row;
      }
    }
  }

  /**
   * `PathsModule`/`PathsService` now exist (T9), but this transition deliberately stayed
   * here rather than moving to a `PathsRepository.publishPath`/`.rejectPath` pair: T9
   * found the outbox drain's document builder has no case for `entity = 'path'` yet
   * (`search-drain-document.builder.ts#planForRows` silently skips, then the drain still
   * deletes, any row whose entity it does not recognise — see `PathsModule`'s doc
   * comment), so there is no search-outbox write to add here that would do anything, and
   * refactoring this already-tested atomic-gate seam for no functional change was judged
   * not worth the risk. No search-outbox write either: the `path` search entity has no
   * producer anywhere yet, the same pre-existing gap `rejectTest` documents for `test`.
   * Gated by `status = 'in_review'` in the `WHERE` clause — the atomic
   * concurrency guard for moderation's decide() (see `ModerationService`'s own comment).
   * Returns `false` when zero rows matched (a losing concurrent decision, or the target no
   * longer exists); the caller maps that to `ALREADY_DECIDED`. `executor` defaults to the
   * top-level `db` — `decide()` passes its own open transaction so this joins the same
   * atomic unit as the `moderation_reviews` insert (owner ruling, 2026-08-29).
   */
  async transitionPath(
    targetId: string,
    status: 'published' | 'rejected',
    executor: DbExecutor = this.dbClient.db,
  ): Promise<boolean> {
    const set = status === 'published' ? { status, publishedAt: new Date() } : { status };
    const rows = await executor
      .update(learning_paths)
      .set(set)
      .where(
        and(
          eq(learning_paths.id, targetId),
          eq(learning_paths.status, 'in_review'),
          isNull(learning_paths.deletedAt),
        ),
      )
      .returning({ id: learning_paths.id });
    return rows.length > 0;
  }

  /**
   * The `content_revisions` row for the submission currently being decided — the value
   * written into `moderation_reviews.revision_no` for a `content` decision (T4a report:
   * "revision_no" design choice). `library_item`/`test`/`path` have no revisions table at
   * all, so their decisions always write `null` — that choice is made by the caller, not
   * here. `executor` defaults to the top-level `db` — `decide()` passes its own open
   * transaction so this reads inside the same atomic unit as the target UPDATE and the
   * `moderation_reviews` insert (owner ruling, 2026-08-29).
   */
  async findLatestContentRevisionNo(
    contentId: string,
    executor: DbExecutor = this.dbClient.db,
  ): Promise<number | null> {
    const [row] = await executor
      .select({ revisionNo: content_revisions.revisionNo })
      .from(content_revisions)
      .where(eq(content_revisions.contentId, contentId))
      .orderBy(desc(content_revisions.revisionNo))
      .limit(1);
    return row?.revisionNo ?? null;
  }

  /**
   * `moderationQueueItemSchema.revisionNo` — "the revision_no of the target's most recent
   * `moderation_reviews` row, or null for a first-time submission with no prior decision"
   * (`packages/contracts/src/moderation.ts`). "Most recent" is read as most recently
   * DECIDED (`created_at DESC`), not the numerically largest `revision_no` — the two
   * usually agree for `content` but are not the same question, and only the former is
   * well-defined when `revision_no` is `null` for every row (every `library_item`/`test`/
   * `path` decision). Batched over the target IDs on one queue page.
   *
   * MINOR-8 fix (2026-08-29): the group/lookup key is `targetType:targetId`, not
   * `targetId` alone — `moderation_reviews` is one shared table across four target types,
   * and `target_id` alone is not a guaranteed-unique key across them (a UUID collision
   * between a `content_items.id` and a `library_items.id` is astronomically unlikely, but
   * "alone is the group key" was stating a correctness property that did not actually
   * hold, not just an acceptable risk).
   */
  async findLatestReviewRevisionNos(
    targets: { targetType: ModerationTargetType; targetId: string }[],
  ): Promise<Map<string, number | null>> {
    const result = new Map<string, number | null>();
    if (targets.length === 0) {
      return result;
    }

    const ids = targets.map((target) => target.targetId);
    const rows = await this.dbClient.db
      .select({
        targetType: moderation_reviews.targetType,
        targetId: moderation_reviews.targetId,
        revisionNo: moderation_reviews.revisionNo,
        createdAt: moderation_reviews.createdAt,
      })
      .from(moderation_reviews)
      .where(inArray(moderation_reviews.targetId, ids));

    const key = (targetType: string, targetId: string) => `${targetType}:${targetId}`;

    const latestByTarget = new Map<string, { revisionNo: number | null; createdAt: Date }>();
    for (const row of rows) {
      const k = key(row.targetType, row.targetId);
      const existing = latestByTarget.get(k);
      if (existing === undefined || row.createdAt > existing.createdAt) {
        latestByTarget.set(k, { revisionNo: row.revisionNo, createdAt: row.createdAt });
      }
    }

    for (const target of targets) {
      const k = key(target.targetType, target.targetId);
      result.set(k, latestByTarget.get(k)?.revisionNo ?? null);
    }
    return result;
  }

  /**
   * `authorId`/`personSummarySchema.author` — batch `auth_user.name` lookup (`05-API.md` §
   * Moderation "Person summaries", owner finding 2026-09-13), one query per queue page or
   * detail read, never one per row. Same source `CertificatesRepository.findDisplayName`/
   * `LeaderboardReadRepository`/`ContentRepository.listVerifiedTeachers` already read for
   * the same purpose. Every id this method is called with comes from `content_items
   * .author_id`, `tests.author_id`, `library_items.submitted_by` or `learning_paths
   * .author_id`, all four `references(() => auth_user.id, { onDelete: 'restrict' })` — an
   * author account can never be hard-deleted while it still owns a row — so a returned map
   * missing a requested id is an invariant violation, not an expected gap; callers throw on
   * it (same posture `CertificatesRepository`'s own callers already take).
   */
  async findDisplayNames(userIds: string[]): Promise<Map<string, string>> {
    if (userIds.length === 0) {
      return new Map();
    }
    const rows = await this.dbClient.db
      .select({ id: auth_user.id, name: auth_user.name, email: auth_user.email })
      .from(auth_user)
      .where(inArray(auth_user.id, [...new Set(userIds)]));
    return new Map(rows.map((row) => [row.id, resolveDisplayName(row.name, row.email)]));
  }

  /**
   * `executor` defaults to the top-level `db` — `decide()` passes its own open
   * transaction so a failure here rolls back the target UPDATE it just committed to
   * (owner ruling, 2026-08-29, "decide() owns ONE transaction").
   */
  async insertReview(
    input: InsertModerationReviewInput,
    executor: DbExecutor = this.dbClient.db,
  ): Promise<ModerationReviewRow> {
    const [row] = await executor
      .insert(moderation_reviews)
      .values({
        targetType: input.targetType,
        targetId: input.targetId,
        revisionNo: input.revisionNo,
        reviewerId: input.reviewerId,
        decision: input.decision,
        reason: input.reason,
      })
      .returning();
    if (!row) {
      throw new Error('moderation_reviews insert returned no row');
    }
    return row;
  }
}
