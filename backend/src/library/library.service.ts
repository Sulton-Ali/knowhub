import { Injectable } from '@nestjs/common';

import {
  ErrorCode,
  type ContentStatus,
  type CreateLibraryItemRequest,
  type LibraryDetailResponse,
  type LibraryListItem,
  type LibraryListQuery,
  type LibraryMineItem,
  type LocaleCode,
  type PatchLibraryItemRequest,
} from '@knowhub/contracts';

import { AuditService } from '../audit/audit.service';
import { AuthzService } from '../auth/guards/authz.service';
import { ModerationService } from '../moderation/moderation.service';
import {
  buildCursorPage,
  clampCursorLimit,
  decodeCursor,
  type CursorPageResult,
} from '../http/cursor-pagination';
import { assertLibraryOwner, throwLibraryDomainError } from './library-domain.error';
import { resolveLibraryTranslation, type ResolvedLibraryTranslation } from './library-locale';
import type { LibraryMineQuery, LibraryPublicListQuery } from './library.dto';
import { hashLibraryUrl, normalizeLibraryUrl } from './library-url';
import {
  LibraryRepository,
  type LatestLibraryReviewRow,
  type LibraryItemRow,
  type LibraryTranslationRow,
  type UpdateLibraryItemPatch,
} from './library.repository';

function toIso(value: Date | null): string | null {
  return value === null ? null : value.toISOString();
}

/**
 * The ONLY `status` transitions a moderator's `PATCH /library/{id}` may write directly,
 * bypassing `decide()` — exactly the two edges `03-ARCHITECTURE.md` § 2's state diagram
 * places OUTSIDE decide()'s ownership (`published --> archived: teacher or moderator`,
 * `archived --> published: restore`). The "teacher" half of `published --> archived`'s
 * diagram label is unreachable on THIS route specifically — `patchItem`'s own
 * `!isModerator && body.status !== undefined` guard, above, already rejects a non-
 * moderator's `status` outright, so only the moderator half of that edge is ever checked
 * against this whitelist; a teacher reaches `published --> archived` some other way (or
 * not at all today), not through this PATCH. `in_review --> published`/`rejected` is the
 * OTHER edge the diagram gives a moderator, and that one is NOT in this list — it is
 * `isModerationDecision`'s pair, always routed through `decide()` instead, never here.
 *
 * Owner ruling, 2026-08-30 — closes a laundering hole two reviewers found: before this
 * whitelist, ANY `status` value from ANY current status wrote here directly with no
 * transition check at all, so a moderator who is also an item's own author could route
 * around the self-moderation ban (`ModerationService#decide()`) in two PATCH calls —
 * `{ status: 'archived' }` from `in_review` (skips `decide()` entirely, no
 * `moderation_reviews` row), then `{ status: 'published' }` from `archived` (skips it
 * again) — ending with their own item published, no review row, no self-moderation check
 * ever running. Mirrors `PathsService#patchPath`'s own `INVALID_TRANSITION` gate
 * (`paths.service.ts`), enumerated rather than inferred, same "identity/state check
 * before any write" posture the self-moderation ban itself uses.
 */
const NON_DECIDE_MODERATOR_STATUS_TRANSITIONS: readonly (readonly [
  ContentStatus,
  ContentStatus,
])[] = [
  ['published', 'archived'],
  ['archived', 'published'],
];

function isLegalDirectStatusTransition(from: ContentStatus, to: ContentStatus): boolean {
  return NON_DECIDE_MODERATOR_STATUS_TRANSITIONS.some(
    ([legalFrom, legalTo]) => from === legalFrom && to === legalTo,
  );
}

function translationInputsFromRecord(
  translations: CreateLibraryItemRequest['translations'],
): { locale: LocaleCode; title: string; description: string }[] {
  const entries: { locale: LocaleCode; title: string; description: string }[] = [];
  for (const [locale, value] of Object.entries(translations)) {
    if (value === undefined) {
      continue;
    }
    entries.push({
      locale: locale as LocaleCode,
      title: value.title,
      description: value.description,
    });
  }
  return entries;
}

function mapListItem(
  row: LibraryItemRow,
  resolved: NonNullable<ReturnType<typeof resolveLibraryTranslation>>,
): LibraryListItem {
  return {
    id: row.id,
    itemType: row.itemType,
    categoryId: row.categoryId,
    url: row.url,
    sourceName: row.sourceName,
    authorName: row.authorName,
    publishedYear: row.publishedYear,
    contentLocale: row.contentLocale,
    locale: resolved.locale,
    translationFallback: resolved.translationFallback,
    title: resolved.translation.title,
    description: resolved.translation.description,
    createdAt: row.createdAt.toISOString(),
  };
}

function mapDetail(
  row: LibraryItemRow,
  resolved: NonNullable<ReturnType<typeof resolveLibraryTranslation>>,
): LibraryDetailResponse {
  return {
    ...mapListItem(row, resolved),
    submittedBy: row.submittedBy,
    lastCheckedAt: toIso(row.lastCheckedAt),
    isReachable: row.isReachable,
    updatedAt: row.updatedAt.toISOString(),
  };
}

/**
 * `GET /library/mine` row — `libraryMineItemSchema` composes `libraryDetailResponseSchema`
 * with `status`/`latestReview`, so this composes `mapDetail` the same way (owner ruling,
 * 2026-08-30, P7-T16b). `latestReview` cast mirrors `ContentService`'s own
 * `mapAuthoringDetailRow` — `LatestLibraryReviewRow.decision` reads as a raw DB `string`,
 * validated against the enum only at the controller's `libraryMineResponseSchema.parse`.
 */
function mapMineItem(
  row: LibraryItemRow,
  resolved: ResolvedLibraryTranslation,
  latestReview: LatestLibraryReviewRow | undefined,
): LibraryMineItem {
  return {
    ...mapDetail(row, resolved),
    status: row.status,
    latestReview:
      latestReview === undefined
        ? null
        : {
            decision: latestReview.decision as NonNullable<
              LibraryMineItem['latestReview']
            >['decision'],
            reason: latestReview.reason,
            createdAt: latestReview.createdAt.toISOString(),
          },
  };
}

@Injectable()
export class LibraryService {
  constructor(
    private readonly repository: LibraryRepository,
    private readonly authz: AuthzService,
    private readonly moderation: ModerationService,
    private readonly audit: AuditService,
  ) {}

  private decodeListCursor(cursor: string): { createdAt: Date; id: string } {
    const payload = decodeCursor(cursor);
    const createdAtRaw = payload['createdAt'];
    const idRaw = payload['id'];
    if (typeof createdAtRaw !== 'string' || typeof idRaw !== 'string') {
      throwLibraryDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: [{ path: 'cursor', code: 'INVALID_CURSOR' }],
      });
    }
    const createdAt = new Date(createdAtRaw);
    if (Number.isNaN(createdAt.getTime())) {
      throwLibraryDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: [{ path: 'cursor', code: 'INVALID_CURSOR' }],
      });
    }
    return { createdAt, id: idRaw };
  }

  private mapRowsToListItems(
    rows: LibraryItemRow[],
    translationsByItemId: Map<string, LibraryTranslationRow[]>,
    requestedLocale: LocaleCode,
  ): LibraryListItem[] {
    const items: LibraryListItem[] = [];
    for (const row of rows) {
      const translations = translationsByItemId.get(row.id) ?? [];
      const resolved = resolveLibraryTranslation(translations, requestedLocale, row.contentLocale);
      if (resolved === undefined) {
        continue;
      }
      items.push(mapListItem(row, resolved));
    }
    return items;
  }

  async listPublished(
    query: LibraryPublicListQuery,
    filters: LibraryListQuery,
    requestedLocale: LocaleCode,
  ): Promise<CursorPageResult<LibraryListItem>> {
    const limit = clampCursorLimit(query.limit);

    let after: { createdAt: Date; id: string } | undefined;
    if (query.cursor !== undefined && query.cursor.trim().length > 0) {
      after = this.decodeListCursor(query.cursor);
    }

    const rows = await this.repository.listPublishedPublic({
      limit: limit + 1,
      after,
      itemType: filters.itemType,
      categoryId: filters.categoryId,
      contentLocale: filters.contentLocale,
      q: filters.q,
    });

    const itemIds = rows.map((row) => row.id);
    const translationRows = await this.repository.listTranslationsForItemIds(itemIds);
    const translationsByItemId = new Map<string, LibraryTranslationRow[]>();
    for (const tr of translationRows) {
      const list = translationsByItemId.get(tr.libraryItemId) ?? [];
      list.push(tr);
      translationsByItemId.set(tr.libraryItemId, list);
    }

    const mapped = this.mapRowsToListItems(rows, translationsByItemId, requestedLocale);

    return buildCursorPage({
      items: mapped,
      limit,
      toCursorPayload: (item) => {
        const row = rows.find((r) => r.id === item.id);
        if (row === undefined) {
          throw new Error('list cursor row missing');
        }
        return { createdAt: row.createdAt.toISOString(), id: item.id };
      },
    });
  }

  /**
   * `GET /library/mine` — the caller's own submissions, every status, `latestReview`
   * batched over the page (owner ruling, 2026-08-30, P7-T16b — docs/05-API.md § Library).
   */
  async listMine(
    ownerId: string,
    query: LibraryMineQuery,
    requestedLocale: LocaleCode,
  ): Promise<CursorPageResult<LibraryMineItem>> {
    const limit = clampCursorLimit(query.limit);

    let after: { createdAt: Date; id: string } | undefined;
    if (query.cursor !== undefined && query.cursor.trim().length > 0) {
      after = this.decodeListCursor(query.cursor);
    }

    const rows = await this.repository.listItemsByOwnerPaginated({
      ownerId,
      limit: limit + 1,
      after,
    });

    const itemIds = rows.map((row) => row.id);
    const translationRows = await this.repository.listTranslationsForItemIds(itemIds);
    const translationsByItemId = new Map<string, LibraryTranslationRow[]>();
    for (const tr of translationRows) {
      const list = translationsByItemId.get(tr.libraryItemId) ?? [];
      list.push(tr);
      translationsByItemId.set(tr.libraryItemId, list);
    }

    // One query for the whole page — never one `moderation_reviews` lookup per row.
    const latestReviews = await this.repository.findLatestReviews(itemIds);

    const mapped: LibraryMineItem[] = [];
    for (const row of rows) {
      const translations = translationsByItemId.get(row.id) ?? [];
      const resolved = resolveLibraryTranslation(translations, requestedLocale, row.contentLocale);
      // Defensive only — every owned item has >=1 translation from creation onward
      // (`createSubmission` requires it) and library items have no per-locale delete
      // route, so this never actually fires; skipping (not throwing) mirrors
      // `mapRowsToListItems`'s own posture for the same impossible case.
      if (resolved === undefined) {
        continue;
      }
      mapped.push(mapMineItem(row, resolved, latestReviews.get(row.id)));
    }

    return buildCursorPage({
      items: mapped,
      limit,
      toCursorPayload: (item) => {
        const row = rows.find((r) => r.id === item.id);
        if (row === undefined) {
          throw new Error('mine cursor row missing');
        }
        return { createdAt: row.createdAt.toISOString(), id: item.id };
      },
    });
  }

  async getPublishedById(
    libraryItemId: string,
    requestedLocale: LocaleCode,
  ): Promise<LibraryDetailResponse> {
    const row = await this.repository.findPublishedItemById(libraryItemId);
    if (row === undefined) {
      throwLibraryDomainError(ErrorCode.NOT_FOUND);
    }
    const translations = await this.repository.listTranslations(libraryItemId);
    const resolved = resolveLibraryTranslation(translations, requestedLocale, row.contentLocale);
    if (resolved === undefined) {
      throwLibraryDomainError(ErrorCode.NOT_FOUND);
    }
    return mapDetail(row, resolved);
  }

  async createSubmission(
    submittedBy: string,
    body: CreateLibraryItemRequest,
  ): Promise<LibraryDetailResponse> {
    const translationRows = translationInputsFromRecord(body.translations);
    if (translationRows.length === 0) {
      throwLibraryDomainError(ErrorCode.MISSING_TRANSLATION);
    }

    const normalisedUrl = normalizeLibraryUrl(body.url);
    const urlHash = hashLibraryUrl(body.url);

    let row: LibraryItemRow;
    try {
      row = await this.repository.insertItemWithTranslations(
        {
          submittedBy,
          categoryId: body.categoryId,
          itemType: body.itemType,
          url: normalisedUrl,
          urlHash,
          sourceName: body.sourceName ?? null,
          authorName: body.authorName ?? null,
          publishedYear: body.publishedYear ?? null,
          contentLocale: body.contentLocale ?? null,
          status: 'in_review',
        },
        translationRows,
      );
    } catch (error) {
      if (this.repository.isUrlHashUniqueViolation(error)) {
        throwLibraryDomainError(ErrorCode.DUPLICATE_LIBRARY_URL);
      }
      throw error;
    }

    const storedTranslations = await this.repository.listTranslations(row.id);
    const resolved = resolveLibraryTranslation(
      storedTranslations,
      translationRows[0]!.locale,
      row.contentLocale,
    );
    if (resolved === undefined) {
      throwLibraryDomainError(ErrorCode.MISSING_TRANSLATION);
    }
    return mapDetail(row, resolved);
  }

  private async assertCanMutate(userId: string, row: LibraryItemRow): Promise<boolean> {
    const isModerator = await this.authz.satisfiesRoleRequirement(userId, 'moderator');
    if (isModerator) {
      return true;
    }
    const isTeacher = await this.authz.satisfiesRoleRequirement(userId, 'teacher');
    if (!isTeacher) {
      throwLibraryDomainError(ErrorCode.ACCESS_DENIED);
    }
    assertLibraryOwner(row.submittedBy, userId);
    return false;
  }

  async patchItem(
    userId: string,
    libraryItemId: string,
    body: PatchLibraryItemRequest,
    requestedLocale: LocaleCode,
  ): Promise<LibraryDetailResponse> {
    const row = await this.repository.findItemById(libraryItemId);
    if (row === undefined) {
      throwLibraryDomainError(ErrorCode.NOT_FOUND);
    }
    const isModerator = await this.assertCanMutate(userId, row);

    if (!isModerator && body.status !== undefined) {
      throwLibraryDomainError(ErrorCode.ACCESS_DENIED);
    }

    // Owner ruling, 2026-08-29 — "direct publish routes DELEGATE": a moderator setting
    // `status` to `published`/`rejected` on an `in_review` item routes through the
    // moderation decide flow internally, so it also writes the `moderation_reviews` row,
    // the `content.approved`/`content.rejected` notification and an audit-log entry —
    // not just the status column. Every other `status` value/transition a moderator can
    // set is validated against the whitelist below (e.g. `published --> archived` is
    // legal, most others are not) — this route is not a full moderation-decide
    // replacement, only this one pair, per the ruling's scope.
    const isModerationDecision =
      isModerator &&
      row.status === 'in_review' &&
      (body.status === 'published' || body.status === 'rejected');

    // Validated up front, before any write — a missing `reason` on a reject must never
    // let the field/translation patch below commit only to be followed by a validation
    // failure with nothing to show for it.
    if (isModerationDecision && body.status === 'rejected' && body.reason === undefined) {
      throwLibraryDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: [{ path: 'reason', code: 'REQUIRED' }],
      });
    }

    // Also validated up front, before any write — see `isLegalDirectStatusTransition`'s
    // own doc comment for why this exists and exactly what it allows.
    if (
      body.status !== undefined &&
      !isModerationDecision &&
      !isLegalDirectStatusTransition(row.status, body.status)
    ) {
      throwLibraryDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: [{ path: 'status', code: 'INVALID_TRANSITION' }],
      });
    }

    const patch: UpdateLibraryItemPatch = {};

    if (body.itemType !== undefined) {
      patch.itemType = body.itemType;
    }
    if (body.categoryId !== undefined) {
      patch.categoryId = body.categoryId;
    }
    if (body.sourceName !== undefined) {
      patch.sourceName = body.sourceName;
    }
    if (body.authorName !== undefined) {
      patch.authorName = body.authorName;
    }
    if (body.publishedYear !== undefined) {
      patch.publishedYear = body.publishedYear;
    }
    if (body.contentLocale !== undefined) {
      patch.contentLocale = body.contentLocale;
    }
    if (body.url !== undefined) {
      patch.url = normalizeLibraryUrl(body.url);
      patch.urlHash = hashLibraryUrl(body.url);
    }

    if (body.status !== undefined && !isModerationDecision) {
      patch.status = body.status;
    }

    const translationUpdates: { locale: LocaleCode; title: string; description: string }[] = [];
    if (body.translations !== undefined) {
      for (const [locale, value] of Object.entries(body.translations)) {
        if (value === undefined) {
          continue;
        }
        translationUpdates.push({
          locale: locale as LocaleCode,
          title: value.title,
          description: value.description,
        });
      }
    }

    // The field/translation write runs BEFORE the moderation decision below — a
    // duplicate-URL 409 (or any other write failure) here must leave the item
    // `in_review`, undecided, not `published`/`rejected` with the rest of the same PATCH
    // body silently dropped. Mirrors the MINOR-7 lesson on
    // `ContentService#upsertTranslation`: the write that can fail runs first, the step
    // that can't be undone runs only once it has succeeded.
    let updated = row;
    if (Object.keys(patch).length > 0 || translationUpdates.length > 0) {
      try {
        updated = await this.repository.patchItemWithSearchOutbox(row, patch, translationUpdates);
      } catch (error) {
        if (this.repository.isUrlHashUniqueViolation(error)) {
          throwLibraryDomainError(ErrorCode.DUPLICATE_LIBRARY_URL);
        }
        throw error;
      }
    }

    if (isModerationDecision) {
      if (body.status === 'published') {
        await this.moderation.approve(userId, 'library_item', libraryItemId);
      } else {
        await this.moderation.reject(
          userId,
          'library_item',
          libraryItemId,
          'rejected',
          // Validated non-undefined up front, above — `isModerationDecision` and
          // `body.status === 'rejected'` here are the exact same guard that check ran
          // under.
          body.reason as string,
        );
      }
      // `@Audited` is a whole-route decorator and this route also serves ordinary
      // teacher edits — writing the audit row here, only on this branch, keeps it out of
      // the log for every PATCH that is not a moderation decision.
      await this.audit.write({
        actorId: userId,
        action: body.status === 'published' ? 'moderation.approve' : 'moderation.reject',
        targetType: 'moderation_decision',
        targetId: libraryItemId,
      });
      const refreshed = await this.repository.findItemById(libraryItemId);
      if (refreshed === undefined) {
        throwLibraryDomainError(ErrorCode.NOT_FOUND);
      }
      updated = refreshed;
    }

    const translations = await this.repository.listTranslations(libraryItemId);
    const resolved = resolveLibraryTranslation(
      translations,
      requestedLocale,
      updated.contentLocale,
    );
    if (resolved === undefined) {
      throwLibraryDomainError(ErrorCode.MISSING_TRANSLATION);
    }
    return mapDetail(updated, resolved);
  }

  async softDeleteItem(userId: string, libraryItemId: string): Promise<void> {
    const row = await this.repository.findItemById(libraryItemId);
    if (row === undefined) {
      throwLibraryDomainError(ErrorCode.NOT_FOUND);
    }
    await this.assertCanMutate(userId, row);
    await this.repository.softDeleteWithSearchOutbox(row);
  }
}
