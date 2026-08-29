import { Inject, Injectable, Logger } from '@nestjs/common';

import {
  cursorPaginationMetaSchema,
  ErrorCode,
  LOCALE_CODES,
  type AdminBadgesQuery,
  type AwardBadgeResponse,
  type BadgeDefinition,
  type CreateBadgeRequest,
  type CursorPaginationMeta,
  type LocaleCode,
  type MeBadgesQuery,
  type PatchBadgeRequest,
  type UserBadge,
} from '@knowhub/contracts';

import type { DbClient } from '../db/client';
import { DRIZZLE } from '../db/db.constants';
import {
  buildCursorPage,
  clampCursorLimit,
  decodeCursor,
  encodeCursor,
  type CursorPageResult,
} from '../http/cursor-pagination';
import { throwBadgesDomainError } from './badges-domain.error';
import { resolveBadgeTranslation } from './badges-locale';
import {
  BadgesRepository,
  type BadgeRow,
  type BadgeTranslationRow,
  type ListAdminBadgesCursor,
  type ListUserBadgesCursor,
  type UserBadgeJoinRow,
} from './badges.repository';

function mapUserBadge(
  row: UserBadgeJoinRow,
  translations: BadgeTranslationRow[],
  requestedLocale: LocaleCode,
): UserBadge | undefined {
  const resolved = resolveBadgeTranslation(translations, requestedLocale);
  // Every seeded badge carries all three locales; a badge with none is a data-integrity
  // gap, not a client error — skipped here the same way `library.service.ts`'s
  // `mapRowsToListItems` skips a row it cannot resolve, rather than fabricating a name.
  if (resolved === undefined) {
    return undefined;
  }
  return {
    id: row.id,
    slug: row.slug,
    kind: row.kind,
    iconMediaId: row.iconMediaId,
    pointsReward: row.pointsReward,
    locale: resolved.locale,
    translationFallback: resolved.translationFallback,
    name: resolved.translation.name,
    description: resolved.translation.description,
    awardedAt: row.awardedAt.toISOString(),
    reason: row.reason,
  };
}

@Injectable()
export class BadgesService {
  private readonly logger = new Logger(BadgesService.name);

  constructor(
    @Inject(DRIZZLE) private readonly dbClient: DbClient,
    private readonly repository: BadgesRepository,
  ) {}

  private decodeListCursor(cursor: string): ListUserBadgesCursor {
    const payload = decodeCursor(cursor);
    const awardedAtRaw = payload['awardedAt'];
    const idRaw = payload['id'];
    if (typeof awardedAtRaw !== 'string' || typeof idRaw !== 'string') {
      throwBadgesDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: [{ path: 'cursor', code: 'INVALID_CURSOR' }],
      });
    }
    const awardedAt = new Date(awardedAtRaw);
    if (Number.isNaN(awardedAt.getTime())) {
      throwBadgesDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: [{ path: 'cursor', code: 'INVALID_CURSOR' }],
      });
    }
    return { awardedAt, id: idRaw };
  }

  /** `GET /me/badges` (docs/05-API.md § Scoring and gamification). */
  async listMyBadges(
    userId: string,
    query: MeBadgesQuery,
    requestedLocale: LocaleCode,
  ): Promise<CursorPageResult<UserBadge>> {
    const limit = clampCursorLimit(query.limit);

    let after: ListUserBadgesCursor | undefined;
    if (query.cursor !== undefined && query.cursor.trim().length > 0) {
      after = this.decodeListCursor(query.cursor);
    }

    const rows = await this.repository.listUserBadges({ userId, limit: limit + 1, after });
    const translations = await this.repository.listTranslationsForBadgeIds(
      rows.map((row) => row.badgeId),
    );
    const translationsByBadgeId = new Map<string, BadgeTranslationRow[]>();
    for (const tr of translations) {
      const list = translationsByBadgeId.get(tr.badgeId) ?? [];
      list.push(tr);
      translationsByBadgeId.set(tr.badgeId, list);
    }

    const mapped: UserBadge[] = [];
    const rowsById = new Map<string, UserBadgeJoinRow>();
    for (const row of rows) {
      const item = mapUserBadge(row, translationsByBadgeId.get(row.badgeId) ?? [], requestedLocale);
      if (item !== undefined) {
        mapped.push(item);
        rowsById.set(item.id, row);
      }
    }

    return buildCursorPage({
      items: mapped,
      limit,
      toCursorPayload: (item) => {
        const row = rowsById.get(item.id);
        if (row === undefined) {
          throw new Error('me/badges cursor row missing');
        }
        return { awardedAt: row.awardedAt.toISOString(), id: item.id };
      },
    });
  }

  /**
   * `POST /badges/{id}/award` (docs/05-API.md § Scoring and gamification, owner ruling
   * 2026-08-28) — teacher-only, `kind='manual'` badges only, and `is_active` badges only
   * (owner ruling 2026-08-29 — see the `isActive` check below). Idempotent: a second
   * award of the same badge to the same user returns the ALREADY-HELD row rather than a
   * `409` (`user_badges (user_id, badge_id)` is `UNIQUE`), so this method never throws on
   * a repeat call with the same inputs.
   *
   * The `kind`/`is_active` checks run TWICE: once here, before opening a transaction, so
   * an obviously-bad request (wrong kind, already-retired badge) fails fast with a clean
   * error and no DB write; and once again inside the award transaction below, re-reading
   * `badges` there. The first check is a friendly fast-fail — a moderator can deactivate
   * or edit the badge between the two reads. The in-transaction re-read narrows that race
   * window (a plain `SELECT`, not a lock), it does not close it absolutely — a
   * conditional insert or `SELECT ... FOR SHARE` is deferred to the Phase 7 badge-admin
   * work.
   */
  async awardBadgeManually(
    badgeId: string,
    userId: string,
    awardedBy: string,
    reason: string | undefined,
    requestedLocale: LocaleCode,
  ): Promise<AwardBadgeResponse> {
    const badge = await this.repository.findBadgeById(badgeId);
    if (!badge) {
      throwBadgesDomainError(ErrorCode.NOT_FOUND);
    }
    if (badge.kind !== 'manual') {
      throwBadgesDomainError(ErrorCode.BADGE_NOT_MANUAL);
    }
    // Owner ruling, 2026-08-29: is_active=false blocks BOTH award paths. Automatic
    // evaluation already skips inactive badges (`listActiveAutomaticBadges`); manual
    // award must not be a back door around a badge the catalogue has retired.
    if (!badge.isActive) {
      throwBadgesDomainError(ErrorCode.BADGE_INACTIVE);
    }
    const userExists = await this.repository.userExists(userId);
    if (!userExists) {
      throwBadgesDomainError(ErrorCode.NOT_FOUND);
    }

    const award = await this.dbClient.db.transaction(async (tx) => {
      // The race-narrowing re-read (see the doc comment above) — a fresh row from INSIDE
      // this transaction, not the `badge` fetched before it opened.
      const currentBadge = await this.repository.findBadgeById(badgeId, tx);
      if (!currentBadge) {
        throwBadgesDomainError(ErrorCode.NOT_FOUND);
      }
      if (currentBadge.kind !== 'manual') {
        throwBadgesDomainError(ErrorCode.BADGE_NOT_MANUAL);
      }
      if (!currentBadge.isActive) {
        throwBadgesDomainError(ErrorCode.BADGE_INACTIVE);
      }

      const result = await this.repository.awardBadge(tx, {
        userId,
        badgeId,
        awardedBy,
        reason: reason ?? null,
      });
      // Points are awarded ONLY when the insert actually inserted — a re-award (or a
      // concurrent request that lost the ON CONFLICT race) must never re-award points.
      if (result.inserted && currentBadge.pointsReward > 0) {
        const pointsAward = await this.repository.awardBadgePoints(tx, {
          userId,
          badgeId,
          points: currentBadge.pointsReward,
        });
        // `user_badges` was just inserted fresh, so `idempotent_award` should never
        // already hold a (userId, 'badge', badgeId) row — this should be impossible. Log
        // it rather than silently dropping the points, so a genuine divergence is visible
        // instead of a student quietly missing a badge's points.
        if (!pointsAward.inserted) {
          this.logger.warn(
            `awardBadgeManually: awardBadgePoints no-op for a freshly-inserted badge — user ${userId}, badge ${currentBadge.slug} (${badgeId})`,
          );
        }
      }
      return { result, badge: currentBadge };
    });

    const translations = await this.repository.listTranslationsForBadgeIds([badgeId]);
    const resolved = resolveBadgeTranslation(translations, requestedLocale);
    if (resolved === undefined) {
      throw new Error(`awardBadgeManually: badge ${badgeId} has no translations for any locale`);
    }

    return {
      id: award.result.row.id,
      userId: award.result.row.userId,
      slug: award.badge.slug,
      kind: award.badge.kind,
      iconMediaId: award.badge.iconMediaId,
      pointsReward: award.badge.pointsReward,
      locale: resolved.locale,
      translationFallback: resolved.translationFallback,
      name: resolved.translation.name,
      description: resolved.translation.description,
      awardedAt: award.result.row.awardedAt.toISOString(),
      reason: award.result.row.reason,
      // `award.result.row.awardedBy` is always this call's `awardedBy` on first insert,
      // and the ORIGINAL awarder on a replay — never overwritten by a second award, same
      // as every other idempotent-award reasoning in this module.
      awardedBy: award.result.row.awardedBy ?? awardedBy,
    };
  }

  // ——— GET/POST/PATCH/DELETE /admin/badges (Phase 7 badge-admin) ———

  private decodeAdminListCursor(cursor: string): ListAdminBadgesCursor {
    const payload = decodeCursor(cursor);
    const slugRaw = payload['slug'];
    if (typeof slugRaw !== 'string' || slugRaw.length === 0) {
      throwBadgesDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: [{ path: 'cursor', code: 'INVALID_CURSOR' }],
      });
    }
    return { slug: slugRaw };
  }

  /** `GET /admin/badges` (docs/05-API.md § Moderation (admin panel), owner ruling
   * 2026-08-30). Deliberately includes inactive badges — a moderator managing the
   * catalogue needs to see (and reactivate) an archived one. Batches the translation
   * fetch across the whole page, same shape as `listMyBadges` above, rather than
   * `toBadgeDefinition`'s one-row-at-a-time query (fine for a single create/patch
   * response, wrong for a list). A row with no translation in any locale is skipped, not
   * thrown on — same "data-integrity gap, not a client error" posture `mapUserBadge`
   * documents; `createBadge`/`patchBadge` guarantee this is unreachable in practice.
   *
   * `hasMore`/`nextCursor` are derived from the RAW `limit + 1` fetch and the raw window
   * (`rows.slice(0, limit)`), never from the post-filter `mapped` array — `buildCursorPage`
   * assumes the array it is given already carries the look-ahead row, which is only true
   * pre-filter. If a skipped (translation-less) row shrinks `mapped.length` to `<= limit`,
   * deriving `hasMore` from `mapped` would wrongly report the end of the list and the
   * cursor chain would terminate, leaving every row after the skip permanently
   * unreachable through this endpoint (bug found in delta review, fixed 2026-08-30). The
   * `nextCursor` anchors to the last RAW row of the window — not the last mapped item —
   * so a skip inside the window still advances the cursor past it. */
  async listAdminBadges(
    query: AdminBadgesQuery,
    requestedLocale: LocaleCode,
  ): Promise<CursorPageResult<BadgeDefinition>> {
    const limit = clampCursorLimit(query.limit);

    let after: ListAdminBadgesCursor | undefined;
    if (query.cursor !== undefined && query.cursor.trim().length > 0) {
      after = this.decodeAdminListCursor(query.cursor);
    }

    const rows = await this.repository.listAdminBadges({ limit: limit + 1, after });
    const hasMore = rows.length > limit;
    const windowRows = rows.slice(0, limit);

    const translations = await this.repository.listTranslationsForBadgeIds(
      windowRows.map((row) => row.id),
    );
    const translationsByBadgeId = new Map<string, BadgeTranslationRow[]>();
    for (const tr of translations) {
      const list = translationsByBadgeId.get(tr.badgeId) ?? [];
      list.push(tr);
      translationsByBadgeId.set(tr.badgeId, list);
    }

    const mapped: BadgeDefinition[] = [];
    for (const row of windowRows) {
      const resolved = resolveBadgeTranslation(
        translationsByBadgeId.get(row.id) ?? [],
        requestedLocale,
      );
      if (resolved === undefined) {
        continue;
      }
      mapped.push({
        id: row.id,
        slug: row.slug,
        kind: row.kind,
        iconMediaId: row.iconMediaId,
        rule: (row.rule ?? null) as BadgeDefinition['rule'],
        pointsReward: row.pointsReward,
        isActive: row.isActive,
        locale: resolved.locale,
        translationFallback: resolved.translationFallback,
        name: resolved.translation.name,
        description: resolved.translation.description,
      });
    }

    const lastWindowRow = windowRows.at(-1);
    const meta: CursorPaginationMeta = {
      hasMore,
      ...(hasMore && lastWindowRow !== undefined
        ? { nextCursor: encodeCursor({ slug: lastWindowRow.slug }) }
        : {}),
    };

    return { data: mapped, meta: cursorPaginationMetaSchema.parse(meta) };
  }

  private async toBadgeDefinition(
    row: BadgeRow,
    requestedLocale: LocaleCode,
  ): Promise<BadgeDefinition> {
    const translations = await this.repository.listTranslationsForBadgeIds([row.id]);
    const resolved = resolveBadgeTranslation(translations, requestedLocale);
    if (resolved === undefined) {
      // Unreachable through `createBadge`/`patchBadge` below — both guarantee at least
      // one translation exists before returning — but kept as a hard failure rather than
      // a fabricated name, matching `awardBadgeManually`'s identical guard.
      throw new Error(`toBadgeDefinition: badge ${row.id} has no translations for any locale`);
    }
    return {
      id: row.id,
      slug: row.slug,
      kind: row.kind,
      iconMediaId: row.iconMediaId,
      rule: (row.rule ?? null) as BadgeDefinition['rule'],
      pointsReward: row.pointsReward,
      isActive: row.isActive,
      locale: resolved.locale,
      translationFallback: resolved.translationFallback,
      name: resolved.translation.name,
      description: resolved.translation.description,
    };
  }

  /** `POST /admin/badges` (docs/05-API.md § Moderation (admin panel), `packages/contracts`
   * `createBadgeRequestSchema`). `pointsReward` nonnegative is ALSO checked here — Phase 7
   * carry-forward from Phase 6 review: the Zod contract already rejects a negative value
   * at the HTTP boundary, but this is the service-boundary backstop for any caller that
   * does not go through it (the DB CHECK added in `badges.schema.ts` is the third layer).
   * `translations` must carry at least one locale — an empty object passes
   * `createBadgeRequestSchema` (`z.partialRecord`, every key optional) but would leave the
   * badge with no name/description anywhere, crashing the FIRST read that resolves it
   * (`toBadgeDefinition` above, `mapUserBadge`, `awardBadgeManually`'s own identical
   * guard) — rejected here instead, before any row is written. */
  async createBadge(
    input: CreateBadgeRequest,
    requestedLocale: LocaleCode,
  ): Promise<BadgeDefinition> {
    if (input.pointsReward < 0) {
      throwBadgesDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: [{ path: 'pointsReward', code: 'TOO_SMALL' }],
      });
    }
    const translationLocales = LOCALE_CODES.filter(
      (locale) => input.translations[locale] !== undefined,
    );
    if (translationLocales.length === 0) {
      throwBadgesDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: [{ path: 'translations', code: 'TRANSLATIONS_REQUIRED' }],
      });
    }

    let row: BadgeRow;
    try {
      row = await this.repository.insertBadge({
        slug: input.slug,
        kind: input.kind,
        iconMediaId: input.iconMediaId ?? null,
        rule: input.rule ?? null,
        pointsReward: input.pointsReward,
        isActive: input.isActive ?? true,
      });
    } catch (error) {
      if (this.repository.isUniqueViolation(error)) {
        throwBadgesDomainError(ErrorCode.SLUG_TAKEN);
      }
      if (this.repository.isForeignKeyViolation(error)) {
        throwBadgesDomainError(ErrorCode.NOT_FOUND);
      }
      throw error;
    }

    for (const locale of translationLocales) {
      const tr = input.translations[locale]!;
      await this.repository.upsertBadgeTranslation({
        badgeId: row.id,
        locale,
        name: tr.name,
        description: tr.description,
      });
    }

    return this.toBadgeDefinition(row, requestedLocale);
  }

  /** `PATCH /admin/badges/{id}` — same nonnegative backstop as `createBadge` above.
   * `translations` only UPSERTS the locales the caller sent (same as
   * `TaxonomyService.patch`) — it can never remove the last remaining translation, so a
   * badge that passed `createBadge`'s translations-required gate can never regress to
   * zero translations through this path. */
  async patchBadge(
    badgeId: string,
    input: PatchBadgeRequest,
    requestedLocale: LocaleCode,
  ): Promise<BadgeDefinition> {
    const existing = await this.repository.findBadgeById(badgeId);
    if (existing === undefined) {
      throwBadgesDomainError(ErrorCode.NOT_FOUND);
    }
    if (input.pointsReward !== undefined && input.pointsReward < 0) {
      throwBadgesDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: [{ path: 'pointsReward', code: 'TOO_SMALL' }],
      });
    }

    const patch: Parameters<BadgesRepository['updateBadge']>[1] = {};
    if (input.slug !== undefined) {
      patch.slug = input.slug;
    }
    if (input.kind !== undefined) {
      patch.kind = input.kind;
    }
    if (input.iconMediaId !== undefined) {
      patch.iconMediaId = input.iconMediaId;
    }
    if (input.rule !== undefined) {
      patch.rule = input.rule;
    }
    if (input.pointsReward !== undefined) {
      patch.pointsReward = input.pointsReward;
    }
    if (input.isActive !== undefined) {
      patch.isActive = input.isActive;
    }

    let row = existing;
    try {
      if (Object.keys(patch).length > 0) {
        row = await this.repository.updateBadge(badgeId, patch);
      }
    } catch (error) {
      if (this.repository.isUniqueViolation(error)) {
        throwBadgesDomainError(ErrorCode.SLUG_TAKEN);
      }
      if (this.repository.isForeignKeyViolation(error)) {
        throwBadgesDomainError(ErrorCode.NOT_FOUND);
      }
      throw error;
    }

    if (input.translations !== undefined) {
      for (const locale of LOCALE_CODES) {
        const tr = input.translations[locale];
        if (tr !== undefined) {
          await this.repository.upsertBadgeTranslation({
            badgeId,
            locale,
            name: tr.name,
            description: tr.description,
          });
        }
      }
    }

    return this.toBadgeDefinition(row, requestedLocale);
  }

  /** `DELETE /admin/badges/{id}` — `409 BADGE_IN_USE` when at least one `user_badges` row
   * references this badge (`user_badges.badge_id` is `ON DELETE RESTRICT`); deactivate
   * (`PATCH … { isActive: false }`) instead of deleting an awarded badge. */
  async deleteBadge(badgeId: string): Promise<void> {
    const existing = await this.repository.findBadgeById(badgeId);
    if (existing === undefined) {
      throwBadgesDomainError(ErrorCode.NOT_FOUND);
    }

    const holderCount = await this.repository.countUserBadgesForBadge(badgeId);
    if (holderCount > 0) {
      throwBadgesDomainError(ErrorCode.BADGE_IN_USE);
    }

    await this.repository.deleteBadge(badgeId);
  }
}
