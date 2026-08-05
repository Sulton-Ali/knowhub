import { Inject, Injectable } from '@nestjs/common';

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
}
