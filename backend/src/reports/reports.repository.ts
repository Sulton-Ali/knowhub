import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, lt, or, type SQL } from 'drizzle-orm';

import type { DbClient } from '../db/client';
import { DRIZZLE } from '../db/db.constants';
import { reports } from '../db/schema/moderation.schema';

export type ReportRow = typeof reports.$inferSelect;

export type InsertReportInput = {
  reporterId: string;
  targetType: string;
  targetId: string;
  reason: string;
  details: string | null;
};

export type ListReportsCursor = { createdAt: Date; id: string };

export type ListReportsParams = {
  status?: string;
  targetType?: string;
  /** Row count to fetch — callers pass `limit + 1` to detect `hasMore`, same convention
   * as `NotificationsInboxRepository.listForUser`. */
  limit: number;
  after?: ListReportsCursor;
};

export type ResolveReportInput = {
  id: string;
  status: 'resolved' | 'dismissed';
  resolvedBy: string;
  resolvedAt: Date;
};

/**
 * The `reports` sub-domain's only DB access (docs/04-DATA-MODEL.md § 9 — `reports`).
 * `reporterId` is `ON DELETE SET NULL` (`moderation.schema.ts`) — a deleted reporter's
 * past reports survive with `reporter_id = NULL`, never cascaded away.
 */
@Injectable()
export class ReportsRepository {
  constructor(@Inject(DRIZZLE) private readonly dbClient: DbClient) {}

  /** `POST /reports` — no uniqueness check: the same user reporting the same target
   * twice inserts a second row (`reports` has no unique index over
   * `(reporter_id, target_type, target_id)` — docs/contracts task decision: duplicates
   * allowed, not guarded here). */
  async insert(input: InsertReportInput): Promise<ReportRow> {
    const [row] = await this.dbClient.db
      .insert(reports)
      .values({
        reporterId: input.reporterId,
        targetType: input.targetType,
        targetId: input.targetId,
        reason: input.reason,
        details: input.details,
      })
      .returning();
    if (!row) {
      throw new Error('reports insert returned no row');
    }
    return row;
  }

  async findById(id: string): Promise<ReportRow | undefined> {
    const [row] = await this.dbClient.db.select().from(reports).where(eq(reports.id, id));
    return row;
  }

  /** `GET /moderation/reports` — optional `status`/`targetType` filters, cursor-paginated
   * newest first, same `(createdAt DESC, id DESC)` tie-break every other cursor list in
   * this repo uses. */
  async list(params: ListReportsParams): Promise<ReportRow[]> {
    const whereParts: SQL[] = [];

    if (params.status !== undefined) {
      whereParts.push(eq(reports.status, params.status as ReportRow['status']));
    }
    if (params.targetType !== undefined) {
      whereParts.push(eq(reports.targetType, params.targetType));
    }
    if (params.after !== undefined) {
      const cursorFilter = or(
        lt(reports.createdAt, params.after.createdAt),
        and(eq(reports.createdAt, params.after.createdAt), lt(reports.id, params.after.id)),
      );
      if (cursorFilter !== undefined) {
        whereParts.push(cursorFilter);
      }
    }

    return this.dbClient.db
      .select()
      .from(reports)
      .where(and(...whereParts))
      .orderBy(desc(reports.createdAt), desc(reports.id))
      .limit(params.limit);
  }

  /** `POST /moderation/reports/{id}/resolve` — atomic conditional update, `WHERE id = ?
   * AND status = 'open'`. Returns `undefined` for BOTH "no such report" and "already
   * decided" (a report not currently `open`); the service tells the two apart with a
   * follow-up `findById` rather than this method racing a separate read against the
   * update. */
  async resolve(input: ResolveReportInput): Promise<ReportRow | undefined> {
    const [row] = await this.dbClient.db
      .update(reports)
      .set({ status: input.status, resolvedBy: input.resolvedBy, resolvedAt: input.resolvedAt })
      .where(and(eq(reports.id, input.id), eq(reports.status, 'open')))
      .returning();
    return row;
  }
}
