import { Injectable } from '@nestjs/common';

import {
  ErrorCode,
  auditLogEntrySchema,
  type AuditLogEntry,
  type AuditLogQuery,
} from '@knowhub/contracts';

import {
  buildCursorPage,
  clampCursorLimit,
  decodeCursor,
  type CursorPageResult,
} from '../http/cursor-pagination';
import type { AuditLogRow } from '../audit/audit.repository';
import { AuditService } from '../audit/audit.service';
import { throwAdminDomainError } from './admin-domain.error';

function mapAuditLogEntry(row: AuditLogRow): AuditLogEntry {
  return auditLogEntrySchema.parse({
    id: String(row.id),
    actorId: row.actorId,
    action: row.action,
    targetType: row.targetType,
    targetId: row.targetId,
    before: row.before,
    after: row.after,
    createdAt: row.createdAt.toISOString(),
  });
}

/**
 * `GET /admin/audit-log` (docs/05-API.md § Moderation (admin panel), super_admin).
 * Read-only over `audit_log` — newest `id` first, `id` serialised as a string
 * (`packages/contracts/src/admin.ts`'s `auditLogEntrySchema` header comment: a
 * `bigserial` can exceed `Number.MAX_SAFE_INTEGER`, and JSON has no distinct integer
 * type).
 */
@Injectable()
export class AdminAuditLogService {
  private decodeListCursor(cursor: string): number {
    const payload = decodeCursor(cursor);
    const idRaw = payload['id'];
    if (typeof idRaw !== 'string' || idRaw.trim().length === 0) {
      throwAdminDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: [{ path: 'cursor', code: 'INVALID_CURSOR' }],
      });
    }
    const id = Number(idRaw);
    if (!Number.isFinite(id)) {
      throwAdminDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: [{ path: 'cursor', code: 'INVALID_CURSOR' }],
      });
    }
    return id;
  }

  constructor(private readonly audit: AuditService) {}

  async list(query: AuditLogQuery): Promise<CursorPageResult<AuditLogEntry>> {
    const limit = clampCursorLimit(query.limit);

    let beforeId: number | undefined;
    if (query.cursor !== undefined && query.cursor.trim().length > 0) {
      beforeId = this.decodeListCursor(query.cursor);
    }

    const rows = await this.audit.list({
      targetType: query.targetType,
      actorId: query.actorId,
      limit: limit + 1,
      beforeId,
    });

    return buildCursorPage({
      items: rows.map(mapAuditLogEntry),
      limit,
      toCursorPayload: (item) => ({ id: item.id }),
    });
  }
}
