import { Injectable } from '@nestjs/common';

import {
  ErrorCode,
  type MePointsResponse,
  type MeStatsResponse,
  type PointEvent,
} from '@knowhub/contracts';

import { buildCursorPage, clampCursorLimit, decodeCursor } from '../http/cursor-pagination';
import { throwScoringDomainError } from './scoring-domain.error';
import { ScoringRepository, type PointEventRow } from './scoring.repository';

function toIso(value: Date): string {
  return value.toISOString();
}

function mapPointEvent(row: PointEventRow): PointEvent {
  return {
    id: row.id,
    sourceType: row.sourceType,
    sourceId: row.sourceId,
    points: row.points,
    reason: row.reason,
    createdAt: toIso(row.createdAt),
  };
}

function decodeListCursor(cursor: string | undefined): { createdAt: Date; id: string } | undefined {
  if (cursor === undefined || cursor.trim().length === 0) {
    return undefined;
  }
  let payload: Record<string, unknown>;
  try {
    payload = decodeCursor(cursor);
  } catch {
    throwScoringDomainError(ErrorCode.VALIDATION_FAILED, {
      fields: [{ path: 'cursor', code: 'INVALID_CURSOR' }],
    });
  }
  const createdAtRaw = payload['createdAt'];
  const idRaw = payload['id'];
  if (typeof createdAtRaw !== 'string' || typeof idRaw !== 'string') {
    throwScoringDomainError(ErrorCode.VALIDATION_FAILED, {
      fields: [{ path: 'cursor', code: 'INVALID_CURSOR' }],
    });
  }
  const createdAt = new Date(createdAtRaw);
  if (Number.isNaN(createdAt.getTime())) {
    throwScoringDomainError(ErrorCode.VALIDATION_FAILED, {
      fields: [{ path: 'cursor', code: 'INVALID_CURSOR' }],
    });
  }
  return { createdAt, id: idRaw };
}

@Injectable()
export class ScoringService {
  constructor(private readonly repository: ScoringRepository) {}

  /**
   * `GET /me/stats`. `user_stats` is a rebuildable cache (docs/04-DATA-MODEL.md § 8) and a
   * brand-new user has no row in it yet — that is not a 404, it is a user whose true totals
   * are all zero. This method synthesises that zero row rather than letting a missing cache
   * row surface as "not found". `updatedAt` on the synthesised row is "now" — there is no
   * cache generation to report, so the honest answer is "this is current as of this read".
   *
   * `rank` (docs/05-API.md § Scoring and gamification, owner ruling 2026-08-29) is the
   * caller's own GLOBAL / `all_time` `leaderboard_entries` rank, read alongside `user_stats`
   * in the same request. The zero-row synthesis path skips that lookup entirely and reports
   * `rank: null` directly — a user with no `user_stats` row has no points to rank by.
   */
  async getStats(userId: string): Promise<MeStatsResponse> {
    const row = await this.repository.findStats(userId);
    if (row === undefined) {
      return {
        totalPoints: 0,
        testsAttempted: 0,
        testsPassed: 0,
        certificatesCount: 0,
        currentStreakDays: 0,
        longestStreakDays: 0,
        lastActiveDate: null,
        rank: null,
        updatedAt: toIso(new Date()),
      };
    }
    const rank = await this.repository.findGlobalRank(userId);
    return {
      totalPoints: row.totalPoints,
      testsAttempted: row.testsAttempted,
      testsPassed: row.testsPassed,
      certificatesCount: row.certificatesCount,
      currentStreakDays: row.currentStreakDays,
      longestStreakDays: row.longestStreakDays,
      lastActiveDate: row.lastActiveDate,
      rank: rank ?? null,
      updatedAt: toIso(row.updatedAt),
    };
  }

  /** `GET /me/points` — the caller's own ledger, newest first, cursor-paginated. `userId`
   * always comes from the authenticated session, never a request parameter. */
  async listPoints(
    userId: string,
    query: { limit?: number; cursor?: string },
  ): Promise<MePointsResponse> {
    const limit = clampCursorLimit(query.limit);
    const after = decodeListCursor(query.cursor);

    const rows = await this.repository.listPointEvents({ userId, limit: limit + 1, after });
    const mapped = rows.map(mapPointEvent);

    return buildCursorPage({
      items: mapped,
      limit,
      toCursorPayload: (item) => {
        const row = rows.find((r) => r.id === item.id);
        if (row === undefined) {
          throw new Error('me/points cursor row missing');
        }
        return { createdAt: toIso(row.createdAt), id: item.id };
      },
    });
  }
}
