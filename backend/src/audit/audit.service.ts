import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';

import type { Request } from 'express';

import type { DbExecutor } from './audit.repository';
import { getClientIp } from '../rate-limit/client-ip';
import { AuditRepository, type AuditWriteInput } from './audit.repository';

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
}
