import { Injectable } from '@nestjs/common';

import {
  ErrorCode,
  type CreatePathRequest,
  type LocaleCode,
  type PathAuthoringItem,
  type PathDetailResponse,
  type PathItem,
  type PathItemCompletion,
  type PathListItem,
  type PathListQuery,
  type PathMineItem,
  type PathMineQuery,
  type PathProgressResponse,
  type PatchPathRequest,
  type PutPathItemsRequest,
} from '@knowhub/contracts';

import { AuditService } from '../audit/audit.service';
import { AuthzService } from '../auth/guards/authz.service';
import { generateSlug } from '../content/slug';
import {
  buildCursorPage,
  clampCursorLimit,
  decodeCursor,
  type CursorPageResult,
} from '../http/cursor-pagination';
import { MediaRepository } from '../media/media.repository';
import { ModerationService } from '../moderation/moderation.service';
import { assertPathOwner, throwPathDomainError } from './paths-domain.error';
import { resolvePathTranslation } from './paths-locale';
import {
  PathsRepository,
  type LearningPathItemRow,
  type LearningPathRow,
  type LearningPathTranslationRow,
  type LatestPathReviewRow,
  type PathTranslationInput,
  type ReplacePathItemInput,
  type UpdatePathPatch,
} from './paths.repository';

function toIso(value: Date | null): string | null {
  return value === null ? null : value.toISOString();
}

/** Matches `TestAnalyticsService`'s `round2` — same two-decimal precision convention as
 * every other computed percent in this codebase (`test_attempts.score_percent` is
 * `numeric(5,2)`). */
function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function mapAuthoringItem(
  row: LearningPathRow,
  translations: LearningPathTranslationRow[],
): PathAuthoringItem {
  return {
    id: row.id,
    authorId: row.authorId,
    categoryId: row.categoryId,
    status: row.status,
    coverMediaId: row.coverMediaId,
    // `paid` exists in the `access_level` DB enum but not in the contract's narrower
    // `AccessLevel` type — monetisation is "modelled, not implemented"
    // (`04-DATA-MODEL.md` § 10) so the API never accepts/returns it yet. Same documented
    // cast `ContentService#mapItemRow` uses for the identical mismatch.
    accessLevel: row.accessLevel as PathAuthoringItem['accessLevel'],
    publishedAt: toIso(row.publishedAt),
    createdAt: row.createdAt.toISOString(),
    translations: translations.map((tr) => ({
      locale: tr.locale,
      title: tr.title,
      slug: tr.slug,
      description: tr.description,
    })),
  };
}

/**
 * `GET /paths/mine` row — `pathMineItemSchema` composes `pathAuthoringItemSchema` with
 * `latestReview`/`items`, so this composes `mapAuthoringItem` the same way (owner ruling,
 * 2026-08-30, P7-T21b). `latestReview` cast mirrors `LibraryService`'s own
 * `mapMineItem`/`AssessmentService`'s `mapLatestReview` — `LatestPathReviewRow.decision`
 * reads as a raw DB `string`, validated against the enum only at the controller's
 * `pathMineResponseSchema.parse`.
 */
function mapMineItem(
  row: LearningPathRow,
  translations: LearningPathTranslationRow[],
  latestReview: LatestPathReviewRow | undefined,
  items: PathItem[],
): PathMineItem {
  return {
    ...mapAuthoringItem(row, translations),
    latestReview:
      latestReview === undefined
        ? null
        : {
            decision: latestReview.decision as NonNullable<
              PathMineItem['latestReview']
            >['decision'],
            reason: latestReview.reason,
            createdAt: latestReview.createdAt.toISOString(),
          },
    items,
  };
}

@Injectable()
export class PathsService {
  constructor(
    private readonly repository: PathsRepository,
    private readonly authz: AuthzService,
    private readonly mediaRepository: MediaRepository,
    private readonly moderation: ModerationService,
    private readonly audit: AuditService,
  ) {}

  private async validateCoverMedia(coverMediaId: string, ownerId: string): Promise<void> {
    const asset = await this.mediaRepository.findAssetById(coverMediaId);
    if (asset === undefined) {
      throwPathDomainError(ErrorCode.NOT_FOUND);
    }
    if (asset.ownerId !== ownerId) {
      throwPathDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: [{ path: 'coverMediaId', code: 'INVALID_MEDIA' }],
      });
    }
    if (asset.status !== 'ready') {
      throwPathDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: [{ path: 'coverMediaId', code: 'MEDIA_NOT_READY' }],
      });
    }
  }

  private assertNoDuplicateLocales(locales: LocaleCode[]): void {
    const seen = new Set<LocaleCode>();
    for (const locale of locales) {
      if (seen.has(locale)) {
        throwPathDomainError(ErrorCode.VALIDATION_FAILED, {
          fields: [{ path: 'translations', code: 'DUPLICATE_LOCALE' }],
        });
      }
      seen.add(locale);
    }
  }

  async createPath(authorId: string, body: CreatePathRequest): Promise<PathAuthoringItem> {
    this.assertNoDuplicateLocales(body.translations.map((tr) => tr.locale));

    if (body.coverMediaId !== undefined) {
      await this.validateCoverMedia(body.coverMediaId, authorId);
    }

    const translationInputs: PathTranslationInput[] = body.translations.map((tr) => ({
      locale: tr.locale,
      title: tr.title,
      slug: tr.slug ?? generateSlug(tr.title),
      description: tr.description ?? null,
    }));

    let row: LearningPathRow;
    try {
      row = await this.repository.insertPathWithTranslations(
        {
          authorId,
          categoryId: body.categoryId,
          accessLevel: body.accessLevel,
          coverMediaId: body.coverMediaId ?? null,
        },
        translationInputs,
      );
    } catch (error) {
      if (this.repository.isUniqueViolation(error)) {
        throwPathDomainError(ErrorCode.SLUG_TAKEN);
      }
      throw error;
    }

    const translations = await this.repository.listTranslations(row.id);
    return mapAuthoringItem(row, translations);
  }

  /**
   * `status` folds two writers into one PATCH, per `patchPathRequestSchema`'s doc comment
   * (`packages/contracts/src/learning-paths.ts`): a teacher-owner submitting (`draft` →
   * `in_review`) and a moderator approving (`in_review` → `published`, delegated to
   * `ModerationService` so it also writes the `moderation_reviews` row, the notification
   * and — via the explicit `audit.write` below, mirroring `LibraryService#patchItem` — the
   * audit-log entry). **Reject/`changes_requested` is deliberately NOT folded in**:
   * unlike `patchLibraryItemRequestSchema`, `patchPathRequestSchema` carries no `reason`
   * field, so there is nowhere to put the `rejection_needs_reason` justification a reject
   * needs. A moderator rejects a path through the existing generic
   * `POST /moderation/path/{id}/reject`, unaffected by this method. Flagged for the owner:
   * if a library-style reject-via-PATCH was actually intended for paths, the contract is
   * missing a `reason` field to carry it.
   */
  async patchPath(
    userId: string,
    pathId: string,
    body: PatchPathRequest,
  ): Promise<PathAuthoringItem> {
    const row = await this.repository.findPathById(pathId);
    if (row === undefined) {
      throwPathDomainError(ErrorCode.NOT_FOUND);
    }

    const isModerator = await this.authz.satisfiesRoleRequirement(userId, 'moderator');
    if (!isModerator) {
      const isTeacher = await this.authz.satisfiesRoleRequirement(userId, 'teacher');
      if (!isTeacher) {
        throwPathDomainError(ErrorCode.ACCESS_DENIED);
      }
      assertPathOwner(row.authorId, userId);
    }

    const isModerationApprove =
      isModerator && row.status === 'in_review' && body.status === 'published';

    if (body.status !== undefined && !isModerationApprove) {
      if (isModerator || body.status !== 'in_review') {
        throwPathDomainError(ErrorCode.VALIDATION_FAILED, {
          fields: [{ path: 'status', code: 'INVALID_TRANSITION' }],
        });
      }
      if (row.status !== 'draft' && row.status !== 'rejected') {
        throwPathDomainError(ErrorCode.VALIDATION_FAILED, {
          fields: [{ path: 'status', code: 'INVALID_TRANSITION' }],
        });
      }
    } else if (!isModerationApprove && row.status !== 'draft' && row.status !== 'rejected') {
      throwPathDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: [{ path: 'status', code: 'NOT_EDITABLE' }],
      });
    }

    const patch: UpdatePathPatch = {};
    // `rejected --> draft: teacher edits` (`03-ARCHITECTURE.md` § 2's state diagram) —
    // mirrors `ContentService#reopenIfRejected`/`AssessmentService#reopenIfRejected`, but
    // folded directly into the patch object (no separate transition endpoint exists for
    // paths) rather than a follow-up write.
    if (!isModerationApprove && row.status === 'rejected') {
      patch.status = 'draft';
    }
    if (body.categoryId !== undefined) {
      patch.categoryId = body.categoryId;
    }
    if (body.coverMediaId !== undefined) {
      if (body.coverMediaId !== null) {
        await this.validateCoverMedia(body.coverMediaId, row.authorId);
      }
      patch.coverMediaId = body.coverMediaId;
    }
    if (body.accessLevel !== undefined) {
      patch.accessLevel = body.accessLevel;
    }
    if (body.status !== undefined && !isModerationApprove) {
      // Validated above: only reachable value here is the teacher's `in_review` submit.
      patch.status = 'in_review';
    }

    const existingTranslations =
      body.translations !== undefined && body.translations.length > 0
        ? await this.repository.listTranslations(pathId)
        : [];
    const translationUpserts: PathTranslationInput[] = [];
    if (body.translations !== undefined) {
      this.assertNoDuplicateLocales(body.translations.map((tr) => tr.locale));
      for (const tr of body.translations) {
        const existing = existingTranslations.find((e) => e.locale === tr.locale);
        const title = tr.title ?? existing?.title;
        if (title === undefined) {
          throwPathDomainError(ErrorCode.VALIDATION_FAILED, {
            fields: [{ path: 'translations', code: 'TITLE_REQUIRED' }],
          });
        }
        const slug = tr.slug ?? (tr.title !== undefined ? generateSlug(tr.title) : existing?.slug);
        if (slug === undefined) {
          throwPathDomainError(ErrorCode.VALIDATION_FAILED, {
            fields: [{ path: 'translations', code: 'SLUG_REQUIRED' }],
          });
        }
        const description =
          tr.description !== undefined ? tr.description : (existing?.description ?? null);
        translationUpserts.push({ locale: tr.locale, title, slug, description });
      }
    }

    let updated = row;
    if (Object.keys(patch).length > 0 || translationUpserts.length > 0) {
      try {
        updated = await this.repository.patchPathWithTranslations(
          pathId,
          patch,
          translationUpserts,
        );
      } catch (error) {
        if (this.repository.isUniqueViolation(error)) {
          throwPathDomainError(ErrorCode.SLUG_TAKEN);
        }
        throw error;
      }
    }

    if (isModerationApprove) {
      await this.moderation.approve(userId, 'path', pathId);
      // `@Audited` is a whole-route decorator; this route also serves ordinary teacher
      // edits, so the audit write happens only on this branch, called explicitly —
      // mirrors `LibraryService#patchItem`.
      await this.audit.write({
        actorId: userId,
        action: 'moderation.approve',
        targetType: 'moderation_decision',
        targetId: pathId,
      });
      const refreshed = await this.repository.findPathById(pathId);
      if (refreshed === undefined) {
        throwPathDomainError(ErrorCode.NOT_FOUND);
      }
      updated = refreshed;
    }

    const translations = await this.repository.listTranslations(pathId);
    return mapAuthoringItem(updated, translations);
  }

  private async loadOwnedEditablePath(pathId: string, userId: string): Promise<LearningPathRow> {
    const row = await this.repository.findPathById(pathId);
    if (row === undefined) {
      throwPathDomainError(ErrorCode.NOT_FOUND);
    }
    assertPathOwner(row.authorId, userId);
    if (row.status !== 'draft' && row.status !== 'rejected') {
      throwPathDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: [{ path: 'status', code: 'NOT_EDITABLE' }],
      });
    }
    return row;
  }

  /**
   * Full-list replacement, per `putPathItemsRequestSchema`'s doc comment — never an
   * in-place reorder (`learning_path_items`' plain immediate `UNIQUE (path_id,
   * sort_order)`, `04-DATA-MODEL.md` § 9). Gated to `draft`/`rejected`, same editable
   * window as every other authored type in this codebase — the doc does not pin this
   * explicitly for paths, but leaving a published path's curriculum silently rewritable
   * without going back through moderation would be a novel exception, not a documented
   * one.
   */
  async replaceItems(
    userId: string,
    pathId: string,
    body: PutPathItemsRequest,
    requestedLocale: LocaleCode,
  ): Promise<PathItem[]> {
    const row = await this.loadOwnedEditablePath(pathId, userId);

    const contentIds = body.items
      .filter((item) => item.itemType === 'content')
      .map((item) => item.contentId);
    const testIds = body.items
      .filter((item) => item.itemType === 'test')
      .map((item) => item.testId);

    if (contentIds.length > 0) {
      const existing = await this.repository.filterExistingContentIds(contentIds);
      const missing = contentIds.find((id) => !existing.has(id));
      if (missing !== undefined) {
        throwPathDomainError(ErrorCode.VALIDATION_FAILED, {
          fields: [{ path: 'items', code: 'INVALID_CONTENT_ID' }],
        });
      }
    }
    if (testIds.length > 0) {
      const existing = await this.repository.filterExistingTestIds(testIds);
      const missing = testIds.find((id) => !existing.has(id));
      if (missing !== undefined) {
        throwPathDomainError(ErrorCode.VALIDATION_FAILED, {
          fields: [{ path: 'items', code: 'INVALID_TEST_ID' }],
        });
      }
    }

    const items: ReplacePathItemInput[] = body.items.map((item) =>
      item.itemType === 'content'
        ? { itemType: 'content', contentId: item.contentId, isRequired: item.isRequired }
        : { itemType: 'test', testId: item.testId, isRequired: item.isRequired },
    );

    await this.repository.replaceItems(pathId, items);

    if (row.status === 'rejected') {
      await this.repository.patchPathWithTranslations(pathId, { status: 'draft' }, []);
    }

    return this.hydratedItems(pathId, requestedLocale);
  }

  private async hydratedItems(pathId: string, requestedLocale: LocaleCode): Promise<PathItem[]> {
    const rows = await this.repository.listItems(pathId);
    return this.hydrateItemRows(rows, requestedLocale);
  }

  private async hydrateItemRows(
    rows: LearningPathItemRow[],
    requestedLocale: LocaleCode,
  ): Promise<PathItem[]> {
    const contentIds = rows
      .filter((row) => row.itemType === 'content' && row.contentId !== null)
      .map((row) => row.contentId as string);
    const testIds = rows
      .filter((row) => row.itemType === 'test' && row.testId !== null)
      .map((row) => row.testId as string);

    const [contentTitles, testTitles] = await Promise.all([
      this.repository.listContentTitles(contentIds),
      this.repository.listTestTitles(testIds),
    ]);

    const titleByContentId = new Map<string, { locale: LocaleCode; title: string }[]>();
    for (const tr of contentTitles) {
      const list = titleByContentId.get(tr.id) ?? [];
      list.push({ locale: tr.locale, title: tr.title });
      titleByContentId.set(tr.id, list);
    }
    const titleByTestId = new Map<string, { locale: LocaleCode; title: string }[]>();
    for (const tr of testTitles) {
      const list = titleByTestId.get(tr.id) ?? [];
      list.push({ locale: tr.locale, title: tr.title });
      titleByTestId.set(tr.id, list);
    }

    return rows.map((row) => {
      const source =
        row.itemType === 'content' && row.contentId !== null
          ? (titleByContentId.get(row.contentId) ?? [])
          : row.testId !== null
            ? (titleByTestId.get(row.testId) ?? [])
            : [];
      const resolved = resolvePathTranslation(source, requestedLocale);
      return {
        id: row.id,
        sortOrder: row.sortOrder,
        itemType: row.itemType,
        contentId: row.contentId,
        testId: row.testId,
        isRequired: row.isRequired,
        title: resolved?.translation.title ?? '',
      };
    });
  }

  /**
   * Batched item hydration for a `GET /paths/mine` page (owner ruling, 2026-08-30,
   * P7-T21b) — one `learning_path_items` query for every path id on the page
   * (`PathsRepository#listItemsForPathIds`), title-hydrated through the SAME
   * `hydrateItemRows` a single path's items already use, then regrouped by `pathId`. Never
   * one `listItems`/`hydrateItemRows` call per path.
   */
  private async hydrateItemsForPaths(
    pathIds: string[],
    requestedLocale: LocaleCode,
  ): Promise<Map<string, PathItem[]>> {
    const rows = await this.repository.listItemsForPathIds(pathIds);
    const hydrated = await this.hydrateItemRows(rows, requestedLocale);

    const byPathId = new Map<string, PathItem[]>();
    rows.forEach((row, index) => {
      const item = hydrated[index];
      if (item === undefined) {
        return;
      }
      const list = byPathId.get(row.pathId) ?? [];
      list.push(item);
      byPathId.set(row.pathId, list);
    });
    return byPathId;
  }

  private decodeMineCursor(cursor: string): { createdAt: Date; id: string } {
    const payload = decodeCursor(cursor);
    const createdAtRaw = payload['createdAt'];
    const idRaw = payload['id'];
    if (typeof createdAtRaw !== 'string' || typeof idRaw !== 'string') {
      throwPathDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: [{ path: 'cursor', code: 'INVALID_CURSOR' }],
      });
    }
    const createdAt = new Date(createdAtRaw);
    if (Number.isNaN(createdAt.getTime())) {
      throwPathDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: [{ path: 'cursor', code: 'INVALID_CURSOR' }],
      });
    }
    return { createdAt, id: idRaw };
  }

  /**
   * `GET /paths/mine` — the caller's own paths, every status, `latestReview` and `items`
   * both batched over the page (owner ruling, 2026-08-30, P7-T21b — docs/05-API.md §
   * Learning paths).
   */
  async listMine(
    ownerId: string,
    query: PathMineQuery,
    requestedLocale: LocaleCode,
  ): Promise<CursorPageResult<PathMineItem>> {
    const limit = clampCursorLimit(query.limit);

    let after: { createdAt: Date; id: string } | undefined;
    if (query.cursor !== undefined && query.cursor.trim().length > 0) {
      after = this.decodeMineCursor(query.cursor);
    }

    const rows = await this.repository.listPathsByOwnerPaginated({
      ownerId,
      limit: limit + 1,
      after,
    });

    const pathIds = rows.map((row) => row.id);
    // One batched query each for the whole page — never one lookup per row.
    const [translationRows, latestReviews, itemsByPathId] = await Promise.all([
      this.repository.listTranslationsForPathIds(pathIds),
      this.repository.findLatestReviewsForPathIds(pathIds),
      this.hydrateItemsForPaths(pathIds, requestedLocale),
    ]);
    const translationsByPathId = new Map<string, LearningPathTranslationRow[]>();
    for (const tr of translationRows) {
      const list = translationsByPathId.get(tr.pathId) ?? [];
      list.push(tr);
      translationsByPathId.set(tr.pathId, list);
    }

    const mapped: PathMineItem[] = rows.map((row) =>
      mapMineItem(
        row,
        translationsByPathId.get(row.id) ?? [],
        latestReviews.get(row.id),
        itemsByPathId.get(row.id) ?? [],
      ),
    );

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

  async listPublished(
    query: PathListQuery,
    requestedLocale: LocaleCode,
    viewerUserId: string | undefined,
  ): Promise<CursorPageResult<PathListItem>> {
    const limit = clampCursorLimit(query.limit);

    let after: { publishedAt: Date; id: string } | undefined;
    if (query.cursor !== undefined && query.cursor.trim().length > 0) {
      const payload = decodeCursor(query.cursor);
      const publishedAtRaw = payload['publishedAt'];
      const idRaw = payload['id'];
      if (typeof publishedAtRaw !== 'string' || typeof idRaw !== 'string') {
        throwPathDomainError(ErrorCode.VALIDATION_FAILED, {
          fields: [{ path: 'cursor', code: 'INVALID_CURSOR' }],
        });
      }
      const publishedAt = new Date(publishedAtRaw);
      if (Number.isNaN(publishedAt.getTime())) {
        throwPathDomainError(ErrorCode.VALIDATION_FAILED, {
          fields: [{ path: 'cursor', code: 'INVALID_CURSOR' }],
        });
      }
      after = { publishedAt, id: idRaw };
    }

    const effectiveLocale = query.locale ?? requestedLocale;

    const rows = await this.repository.listPublishedPublic({
      limit: limit + 1,
      after,
      categoryId: query.categoryId,
      authorId: query.authorId,
      q: query.q,
      authenticated: viewerUserId !== undefined,
    });

    const pathIds = rows.map((row) => row.id);
    const [translationRows, itemsCountByPath] = await Promise.all([
      this.repository.listTranslationsForPathIds(pathIds),
      this.repository.countItemsForPathIds(pathIds),
    ]);
    const translationsByPathId = new Map<string, LearningPathTranslationRow[]>();
    for (const tr of translationRows) {
      const list = translationsByPathId.get(tr.pathId) ?? [];
      list.push(tr);
      translationsByPathId.set(tr.pathId, list);
    }

    const items: PathListItem[] = [];
    for (const row of rows) {
      const resolved = resolvePathTranslation(
        translationsByPathId.get(row.id) ?? [],
        effectiveLocale,
      );
      if (resolved === undefined) {
        continue;
      }
      items.push({
        id: row.id,
        categoryId: row.categoryId,
        authorId: row.authorId,
        coverMediaId: row.coverMediaId,
        accessLevel: row.accessLevel as PathListItem['accessLevel'],
        locale: resolved.locale,
        translationFallback: resolved.translationFallback,
        title: resolved.translation.title,
        slug: resolved.translation.slug,
        description: resolved.translation.description,
        publishedAt: toIso(row.publishedAt),
        createdAt: row.createdAt.toISOString(),
        itemsCount: itemsCountByPath.get(row.id) ?? 0,
      });
    }

    return buildCursorPage({
      items,
      limit,
      toCursorPayload: (item) => {
        const row = rows.find((r) => r.id === item.id);
        if (row?.publishedAt === null || row?.publishedAt === undefined) {
          throw new Error('published path missing publishedAt');
        }
        return { publishedAt: row.publishedAt.toISOString(), id: item.id };
      },
    });
  }

  private assertReadableAccess(row: LearningPathRow, viewerUserId: string | undefined): void {
    if (row.accessLevel === 'registered' && viewerUserId === undefined) {
      throwPathDomainError(ErrorCode.ACCESS_DENIED);
    }
  }

  async getBySlug(
    slug: string,
    requestedLocale: LocaleCode,
    viewerUserId: string | undefined,
  ): Promise<PathDetailResponse> {
    const match = await this.repository.findPublishedBySlug(slug, requestedLocale);
    if (match === undefined) {
      throwPathDomainError(ErrorCode.NOT_FOUND);
    }
    this.assertReadableAccess(match.item, viewerUserId);

    const translations = await this.repository.listTranslations(match.item.id);
    const resolved = resolvePathTranslation(translations, requestedLocale);
    if (resolved === undefined) {
      throwPathDomainError(ErrorCode.NOT_FOUND);
    }

    const items = await this.hydratedItems(match.item.id, requestedLocale);

    return {
      id: match.item.id,
      categoryId: match.item.categoryId,
      authorId: match.item.authorId,
      coverMediaId: match.item.coverMediaId,
      accessLevel: match.item.accessLevel as PathDetailResponse['accessLevel'],
      locale: resolved.locale,
      translationFallback: resolved.translationFallback,
      title: resolved.translation.title,
      slug: resolved.translation.slug,
      description: resolved.translation.description,
      publishedAt: toIso(match.item.publishedAt),
      createdAt: match.item.createdAt.toISOString(),
      items,
    };
  }

  /**
   * Computed at request time, never stored (`04-DATA-MODEL.md` § 9, `AGENTS.md` hard rule
   * 7). Restricted to a **published** path — `learning_paths` has no owner-preview
   * carve-out documented for this endpoint, so a draft/in_review/rejected path's progress
   * is not exposed here, matching how an unpublished item is invisible to every other
   * public GET in this codebase.
   *
   * `learning_path_completions` has two writers (`05-API.md`'s "Completions" note,
   * P7-T9b): `completeItem` below (`content` items, explicit) and
   * `AttemptsPostGradingService` (`test` items, automatic on a pass, in the `attempts`
   * module). This method only reads whatever rows exist.
   */
  async getProgress(userId: string, pathId: string): Promise<PathProgressResponse> {
    const row = await this.repository.findPublishedPathById(pathId);
    if (row === undefined) {
      throwPathDomainError(ErrorCode.NOT_FOUND);
    }

    const items = await this.repository.listItems(pathId);
    const completions = await this.repository.listCompletionsForUser(
      userId,
      items.map((item) => item.id),
    );
    const completedAtByItemId = new Map(completions.map((c) => [c.pathItemId, c.completedAt]));

    const requiredItems = items.filter((item) => item.isRequired);
    const completedRequiredItems = requiredItems.filter((item) => completedAtByItemId.has(item.id));
    const completedItems = items.filter((item) => completedAtByItemId.has(item.id));

    return {
      pathId,
      totalItems: items.length,
      requiredItems: requiredItems.length,
      completedItems: completedItems.length,
      completedRequiredItems: completedRequiredItems.length,
      percent:
        requiredItems.length === 0
          ? null
          : round2((completedRequiredItems.length / requiredItems.length) * 100),
      items: items.map((item) => ({
        pathItemId: item.id,
        isRequired: item.isRequired,
        completedAt: toIso(completedAtByItemId.get(item.id) ?? null),
      })),
    };
  }

  /**
   * `POST /paths/{id}/items/{itemId}/complete` — the explicit `content`-item writer
   * (`05-API.md`'s "Completions" note). Auth: any authenticated user, no role/ownership
   * check — same "student+" surface `getProgress` already exposes.
   *
   * `404 NOT_FOUND` on either an unpublished path (same `findPublishedPathById` gate
   * `getProgress` uses) or an `itemId` that does not belong to `pathId`
   * (`findItemById` scopes on both). `400 VALIDATION_FAILED` when the item resolves but
   * is a `test` item — those complete automatically on a pass
   * (`AttemptsPostGradingService`), never through this endpoint.
   */
  async completeItem(userId: string, pathId: string, itemId: string): Promise<PathItemCompletion> {
    const path = await this.repository.findPublishedPathById(pathId);
    if (path === undefined) {
      throwPathDomainError(ErrorCode.NOT_FOUND);
    }

    const item = await this.repository.findItemById(pathId, itemId);
    if (item === undefined) {
      throwPathDomainError(ErrorCode.NOT_FOUND);
    }
    if (item.itemType !== 'content') {
      throwPathDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: [{ path: 'itemId', code: 'NOT_A_CONTENT_ITEM' }],
      });
    }

    const completion = await this.repository.completeItem(userId, itemId);
    return { pathItemId: completion.pathItemId, completedAt: completion.completedAt.toISOString() };
  }
}
