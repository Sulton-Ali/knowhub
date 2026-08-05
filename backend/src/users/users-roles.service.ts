import { Inject, Injectable } from '@nestjs/common';
import type { Request } from 'express';

import { AuditService } from '../audit/audit.service';
import type { DbClient } from '../db/client';
import { DRIZZLE } from '../db/db.constants';
import type { DbExecutor } from '../audit/audit.repository';
import type { UserRoleRow } from './users-roles.repository';
import { UsersRolesRepository } from './users-roles.repository';

export type GrantRoleInput = {
  targetUserId: string;
  role: UserRoleRow['role'];
  actorId: string;
  req?: Pick<Request, 'ip' | 'ips' | 'knowHubUserId'>;
};

export type RevokeRoleInput = {
  targetUserId: string;
  role: UserRoleRow['role'];
  actorId: string;
  req?: Pick<Request, 'ip' | 'ips' | 'knowHubUserId'>;
};

@Injectable()
export class UsersRolesService {
  constructor(
    @Inject(DRIZZLE) private readonly dbClient: DbClient,
    private readonly repository: UsersRolesRepository,
    private readonly audit: AuditService,
  ) {}

  async grantRole(input: GrantRoleInput): Promise<UserRoleRow> {
    return this.dbClient.db.transaction(async (tx) => this.grantRoleInTransaction(input, tx));
  }

  /** Grants a role and writes audit when participating in a caller-managed transaction. */
  async grantRoleInTransaction(input: GrantRoleInput, executor: DbExecutor): Promise<UserRoleRow> {
    const existing = await this.repository.findRole(input.targetUserId, input.role, executor);
    if (existing) {
      return existing;
    }

    const row = await this.repository.insertRole(
      {
        userId: input.targetUserId,
        role: input.role,
        grantedBy: input.actorId,
      },
      executor,
    );

    const auditPayload = {
      action: 'role.granted',
      targetType: 'user',
      targetId: input.targetUserId,
      after: { role: input.role, grantedBy: input.actorId },
    } as const;

    if (input.req) {
      await this.audit.writeFromRequest(input.req, auditPayload, executor);
    } else {
      await this.audit.write(
        {
          actorId: input.actorId,
          ...auditPayload,
        },
        executor,
      );
    }

    return row;
  }

  async revokeRole(input: RevokeRoleInput): Promise<UserRoleRow | undefined> {
    return this.dbClient.db.transaction(async (tx) => {
      const removed = await this.repository.deleteRole(input.targetUserId, input.role, tx);
      if (!removed) {
        return undefined;
      }

      const auditPayload = {
        action: 'role.revoked',
        targetType: 'user',
        targetId: input.targetUserId,
        before: { role: input.role, grantedBy: removed.grantedBy },
      } as const;

      if (input.req) {
        await this.audit.writeFromRequest(input.req, auditPayload, tx);
      } else {
        await this.audit.write(
          {
            actorId: input.actorId,
            ...auditPayload,
          },
          tx,
        );
      }

      return removed;
    });
  }
}
