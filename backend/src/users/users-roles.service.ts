import { Injectable } from '@nestjs/common';
import type { Request } from 'express';

import { AuditService } from '../audit/audit.service';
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
    private readonly repository: UsersRolesRepository,
    private readonly audit: AuditService,
  ) {}

  async grantRole(input: GrantRoleInput): Promise<UserRoleRow> {
    const existing = await this.repository.findRole(input.targetUserId, input.role);
    if (existing) {
      return existing;
    }

    const row = await this.repository.insertRole({
      userId: input.targetUserId,
      role: input.role,
      grantedBy: input.actorId,
    });

    const auditPayload = {
      action: 'role.granted',
      targetType: 'user',
      targetId: input.targetUserId,
      after: { role: input.role, grantedBy: input.actorId },
    } as const;

    if (input.req) {
      await this.audit.writeFromRequest(input.req, auditPayload);
    } else {
      await this.audit.write({
        actorId: input.actorId,
        ...auditPayload,
      });
    }

    return row;
  }

  async revokeRole(input: RevokeRoleInput): Promise<UserRoleRow | undefined> {
    const removed = await this.repository.deleteRole(input.targetUserId, input.role);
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
      await this.audit.writeFromRequest(input.req, auditPayload);
    } else {
      await this.audit.write({
        actorId: input.actorId,
        ...auditPayload,
      });
    }

    return removed;
  }
}
