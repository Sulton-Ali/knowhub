import { Injectable } from '@nestjs/common';

import {
  ErrorCode,
  reportSchema,
  type CreateReportRequest,
  type Report,
  type ReportsQuery,
  type ResolveReportRequest,
} from '@knowhub/contracts';

import {
  buildCursorPage,
  clampCursorLimit,
  decodeCursor,
  type CursorPageResult,
} from '../http/cursor-pagination';
import { throwReportsDomainError } from './reports-domain.error';
import { ReportsRepository, type ListReportsCursor, type ReportRow } from './reports.repository';

function mapReport(row: ReportRow): Report {
  return reportSchema.parse({
    id: row.id,
    reporterId: row.reporterId,
    targetType: row.targetType,
    targetId: row.targetId,
    reason: row.reason,
    details: row.details,
    status: row.status,
    resolvedBy: row.resolvedBy,
    resolvedAt: row.resolvedAt === null ? null : row.resolvedAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
  });
}

@Injectable()
export class ReportsService {
  constructor(private readonly repository: ReportsRepository) {}

  private decodeListCursor(cursor: string): ListReportsCursor {
    const payload = decodeCursor(cursor);
    const createdAtRaw = payload['createdAt'];
    const idRaw = payload['id'];
    if (typeof createdAtRaw !== 'string' || typeof idRaw !== 'string') {
      throwReportsDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: [{ path: 'cursor', code: 'INVALID_CURSOR' }],
      });
    }
    const createdAt = new Date(createdAtRaw);
    if (Number.isNaN(createdAt.getTime())) {
      throwReportsDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: [{ path: 'cursor', code: 'INVALID_CURSOR' }],
      });
    }
    return { createdAt, id: idRaw };
  }

  /** `POST /reports` (docs/05-API.md § Moderation (admin panel)). `reporterId` is always
   * the CALLER's id, read off the session by the controller — never a body field. No
   * existence check on `targetId`: `reports.target_id` carries no FK (`04-DATA-MODEL.md`
   * § 9), and the contract deliberately does not invent one (`packages/contracts/src/
   * reports.ts` header comment) — an id for a target that never existed, or has since
   * been deleted, still files. No duplicate guard either — the same user can report the
   * same target twice; `reports` has no unique index over
   * `(reporter_id, target_type, target_id)`. */
  async fileReport(reporterId: string, input: CreateReportRequest): Promise<Report> {
    const row = await this.repository.insert({
      reporterId,
      targetType: input.targetType,
      targetId: input.targetId,
      reason: input.reason,
      details: input.details ?? null,
    });
    return mapReport(row);
  }

  /** `GET /moderation/reports` (moderator). Filterable by `status`/`targetType`, cursor
   * pagination — same shape as `NotificationsInboxService.listMyNotifications`. */
  async listForModerator(query: ReportsQuery): Promise<CursorPageResult<Report>> {
    const limit = clampCursorLimit(query.limit);

    let after: ListReportsCursor | undefined;
    if (query.cursor !== undefined && query.cursor.trim().length > 0) {
      after = this.decodeListCursor(query.cursor);
    }

    const rows = await this.repository.list({
      status: query.status,
      targetType: query.targetType,
      limit: limit + 1,
      after,
    });

    const rowsById = new Map(rows.map((row) => [row.id, row]));

    return buildCursorPage({
      items: rows.map(mapReport),
      limit,
      toCursorPayload: (item) => {
        const row = rowsById.get(item.id);
        if (row === undefined) {
          throw new Error('moderation/reports cursor row missing');
        }
        return { createdAt: row.createdAt.toISOString(), id: item.id };
      },
    });
  }

  /** `POST /moderation/reports/{id}/resolve` (moderator). `404 NOT_FOUND` when no such
   * report exists; `409 ALREADY_DECIDED` when it exists but is not currently `open` — the
   * same distinction `resolve` in the repository is built to preserve (its conditional
   * `WHERE status = 'open'` update returns `undefined` for both cases; this is the only
   * place that tells them apart, with one follow-up read). */
  async resolve(
    moderatorId: string,
    reportId: string,
    body: ResolveReportRequest,
  ): Promise<Report> {
    const resolvedAt = new Date();
    const updated = await this.repository.resolve({
      id: reportId,
      status: body.status,
      resolvedBy: moderatorId,
      resolvedAt,
    });

    if (updated !== undefined) {
      return mapReport(updated);
    }

    const existing = await this.repository.findById(reportId);
    if (existing === undefined) {
      throwReportsDomainError(ErrorCode.NOT_FOUND);
    }
    throwReportsDomainError(ErrorCode.ALREADY_DECIDED);
  }
}
