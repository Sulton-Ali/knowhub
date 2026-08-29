import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, lt } from 'drizzle-orm';

import type { Db } from '../db/client';
import type { DbClient } from '../db/client';
import { DRIZZLE } from '../db/db.constants';
import { audit_log } from '../db/schema/identity.schema';

/** Drizzle db handle or an active transaction callback argument. */
export type DbExecutor = Db | Parameters<Parameters<Db['transaction']>[0]>[0];

export type AuditWriteInput = {
  actorId: string | null;
  action: string;
  targetType: string;
  targetId?: string | null;
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
  ipHash?: string | null;
};

export type AuditLogRow = typeof audit_log.$inferSelect;

export type ListAuditLogParams = {
  targetType?: string;
  actorId?: string;
  /** Row count to fetch — callers pass `limit + 1` to detect `hasMore`, same convention
   * as every other cursor list in this repo. */
  limit: number;
  /** `id` (bigserial, `bigint` mode — see `identity.schema.ts`'s `audit_log.id` column)
   * is already a total, gap-free order on its own — no secondary tie-break column is
   * needed the way `createdAt`-keyed lists need one. */
  beforeId?: bigint;
};

@Injectable()
export class AuditRepository {
  constructor(@Inject(DRIZZLE) private readonly dbClient: DbClient) {}

  async insert(entry: AuditWriteInput, executor: DbExecutor = this.dbClient.db): Promise<void> {
    await executor.insert(audit_log).values({
      actorId: entry.actorId,
      action: entry.action,
      targetType: entry.targetType,
      targetId: entry.targetId ?? null,
      before: entry.before ?? null,
      after: entry.after ?? null,
      ipHash: entry.ipHash ?? null,
    });
  }

  /** `GET /admin/audit-log` (super_admin) — newest first, optional `targetType`/`actorId`
   * filters, cursor-paginated on `id` alone. */
  async list(params: ListAuditLogParams): Promise<AuditLogRow[]> {
    const whereParts = [
      params.targetType !== undefined ? eq(audit_log.targetType, params.targetType) : undefined,
      params.actorId !== undefined ? eq(audit_log.actorId, params.actorId) : undefined,
      params.beforeId !== undefined ? lt(audit_log.id, params.beforeId) : undefined,
    ].filter((part) => part !== undefined);

    return this.dbClient.db
      .select()
      .from(audit_log)
      .where(whereParts.length > 0 ? and(...whereParts) : undefined)
      .orderBy(desc(audit_log.id))
      .limit(params.limit);
  }
}
