import { Injectable } from '@nestjs/common';

import {
  ErrorCode,
  type LeaderboardEntry,
  type LeaderboardQuery,
  type LeaderboardResponse,
} from '@knowhub/contracts';

import { buildCursorPage, clampCursorLimit, decodeCursor } from '../http/cursor-pagination';
import { throwScoringDomainError } from './scoring-domain.error';
import { LeaderboardReadRepository, type LeaderboardEntryRow } from './leaderboard-read.repository';

function mapEntry(row: LeaderboardEntryRow): LeaderboardEntry {
  return {
    userId: row.userId,
    displayName: row.displayName,
    rank: row.rank,
    points: row.points,
    computedAt: row.computedAt.toISOString(),
  };
}

/**
 * Cursor identity for `GET /leaderboard` is `(rank, userId)`, not `computedAt`
 * (docs/04-DATA-MODEL.md § 8, "`/leaderboard` cursor identity" — `leaderboard_entries`
 * has no primary key and `rank` alone is not a total order once `RANK()` produces ties).
 */
function decodeListCursor(
  cursor: string | undefined,
): { rank: number; userId: string } | undefined {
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
  const rankRaw = payload['rank'];
  const userIdRaw = payload['userId'];
  if (
    typeof rankRaw !== 'number' ||
    !Number.isInteger(rankRaw) ||
    rankRaw < 1 ||
    typeof userIdRaw !== 'string'
  ) {
    throwScoringDomainError(ErrorCode.VALIDATION_FAILED, {
      fields: [{ path: 'cursor', code: 'INVALID_CURSOR' }],
    });
  }
  return { rank: rankRaw, userId: userIdRaw };
}

@Injectable()
export class LeaderboardService {
  constructor(private readonly repository: LeaderboardReadRepository) {}

  /** `GET /leaderboard` — public read of the `leaderboard_entries` cache, ranked
   * ascending, cursor-paginated on `(rank, userId)`. An empty partition (no user has a
   * qualifying event in this scope/period yet) is an empty page, never a 404. */
  async listEntries(query: LeaderboardQuery): Promise<LeaderboardResponse> {
    const limit = clampCursorLimit(query.limit);
    const after = decodeListCursor(query.cursor);
    const scopeId = query.scope === 'global' ? undefined : query.scopeId;

    const rows = await this.repository.listEntries({
      scope: query.scope,
      scopeId,
      period: query.period,
      limit: limit + 1,
      after,
    });
    const mapped = rows.map(mapEntry);

    return buildCursorPage({
      items: mapped,
      limit,
      toCursorPayload: (item) => ({ rank: item.rank, userId: item.userId }),
    });
  }
}
