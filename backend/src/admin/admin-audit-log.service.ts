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

/** Postgres `bigint`'s ceiling — `audit_log.id` is `bigserial`, i.e. `int8`. A cursor
 * `id` above this decodes fine as a JS `bigint` (which has no upper bound) but is not a
 * value `int8` can hold, so passing it through to the query would reach Postgres and come
 * back as a `22003` (numeric_value_out_of_range) `500`, not a client-facing `400`. */
const INT8_MAX = 9_223_372_036_854_775_807n;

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
 * type). `audit_log.id` is `bigserial('id', { mode: 'bigint' })` in the schema, so the
 * cursor decodes to a real `bigint`, not a `number` — `BigInt(idRaw)` is what actually
 * honours the "can exceed `Number.MAX_SAFE_INTEGER`" claim end to end: a `Number.parseInt`
 * / `Number.isSafeInteger` gate would silently reject a legitimate cursor for a row past
 * that boundary, which is exactly the bug this schema's `bigint` mode exists to avoid.
 * `BigInt(...)` also rejects a fractional string like `"1.5"` (throws `SyntaxError`)
 * before it ever reaches Postgres.
 */
@Injectable()
export class AdminAuditLogService {
  private decodeListCursor(cursor: string): bigint {
    const payload = decodeCursor(cursor);
    const idRaw = payload['id'];
    if (typeof idRaw !== 'string' || idRaw.trim().length === 0) {
      throwAdminDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: [{ path: 'cursor', code: 'INVALID_CURSOR' }],
      });
    }
    let id: bigint;
    try {
      id = BigInt(idRaw);
    } catch {
      throwAdminDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: [{ path: 'cursor', code: 'INVALID_CURSOR' }],
      });
    }
    if (id <= 0n || id > INT8_MAX) {
      throwAdminDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: [{ path: 'cursor', code: 'INVALID_CURSOR' }],
      });
    }
    return id;
  }

  constructor(private readonly audit: AuditService) {}

  async list(query: AuditLogQuery): Promise<CursorPageResult<AuditLogEntry>> {
    const limit = clampCursorLimit(query.limit);

    let beforeId: bigint | undefined;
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
