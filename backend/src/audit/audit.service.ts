import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';

import type { Request } from 'express';

import type { DbExecutor } from './audit.repository';
import { getClientIp } from '../rate-limit/client-ip';
import {
  AuditRepository,
  type AuditLogRow,
  type AuditWriteInput,
  type ListAuditLogParams,
} from './audit.repository';

export function hashClientIp(req: Pick<Request, 'ip' | 'ips'>): string {
  const ip = getClientIp(req);
  return createHash('sha256').update(ip).digest('hex');
}

@Injectable()
export class AuditService {
  constructor(private readonly repository: AuditRepository) {}

  async write(entry: AuditWriteInput, executor?: DbExecutor): Promise<void> {
    await this.repository.insert(entry, executor);
  }

  async writeFromRequest(
    req: Pick<Request, 'ip' | 'ips' | 'knowHubUserId'>,
    entry: Omit<AuditWriteInput, 'actorId' | 'ipHash'> & {
      actorId?: string | null;
      ipHash?: string | null;
    },
    executor?: DbExecutor,
  ): Promise<void> {
    const actorId =
      entry.actorId !== undefined
        ? entry.actorId
        : typeof req.knowHubUserId === 'string'
          ? req.knowHubUserId
          : null;
    await this.write(
      {
        ...entry,
        actorId,
        ipHash: entry.ipHash ?? hashClientIp(req),
      },
      executor,
    );
  }

  /** `GET /admin/audit-log` — the one read this module exposes. `AuditRepository` stays
   * module-private (`AuditModule` exports only this service), the same posture
   * `NotificationsInboxModule` uses for its own repository. */
  async list(params: ListAuditLogParams): Promise<AuditLogRow[]> {
    return this.repository.list(params);
  }
}
