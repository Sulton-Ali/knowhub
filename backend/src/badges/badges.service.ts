import { Inject, Injectable, Logger } from '@nestjs/common';

import {
  ErrorCode,
  type AwardBadgeResponse,
  type LocaleCode,
  type MeBadgesQuery,
  type UserBadge,
} from '@knowhub/contracts';

import type { DbClient } from '../db/client';
import { DRIZZLE } from '../db/db.constants';
import {
  buildCursorPage,
  clampCursorLimit,
  decodeCursor,
  type CursorPageResult,
} from '../http/cursor-pagination';
import { throwBadgesDomainError } from './badges-domain.error';
import { resolveBadgeTranslation } from './badges-locale';
import {
  BadgesRepository,
  type BadgeTranslationRow,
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
}
