import { beforeEach, describe, expect, it, vi } from 'vitest';

import { AuditService } from '../audit/audit.service';
import { UsersRolesRepository } from './users-roles.repository';
import { UsersRolesService } from './users-roles.service';

describe('UsersRolesService', () => {
  const findRole = vi.fn();
  const insertRole = vi.fn();
  const deleteRole = vi.fn();
  const write = vi.fn(async () => undefined);
  const writeFromRequest = vi.fn(async () => undefined);

  let service: UsersRolesService;

  beforeEach(() => {
    findRole.mockReset();
    insertRole.mockReset();
    deleteRole.mockReset();
    write.mockReset();
    writeFromRequest.mockReset();

    service = new UsersRolesService(
      { findRole, insertRole, deleteRole } as unknown as UsersRolesRepository,
      { write, writeFromRequest } as unknown as AuditService,
    );
  });

  it('grants a role and writes role.granted audit entry', async () => {
    findRole.mockResolvedValue(undefined);
    insertRole.mockResolvedValue({
      userId: 'target_1',
      role: 'moderator',
      grantedBy: 'actor_1',
      grantedAt: new Date(),
    });

    const row = await service.grantRole({
      targetUserId: 'target_1',
      role: 'moderator',
      actorId: 'actor_1',
    });

    expect(row.role).toBe('moderator');
    expect(write).toHaveBeenCalledWith({
      actorId: 'actor_1',
      action: 'role.granted',
      targetType: 'user',
      targetId: 'target_1',
      after: { role: 'moderator', grantedBy: 'actor_1' },
    });
  });

  it('revokes a role and writes role.revoked audit entry', async () => {
    deleteRole.mockResolvedValue({
      userId: 'target_1',
      role: 'moderator',
      grantedBy: 'actor_0',
      grantedAt: new Date(),
    });

    const removed = await service.revokeRole({
      targetUserId: 'target_1',
      role: 'moderator',
      actorId: 'actor_1',
    });

    expect(removed?.role).toBe('moderator');
    expect(write).toHaveBeenCalledWith({
      actorId: 'actor_1',
      action: 'role.revoked',
      targetType: 'user',
      targetId: 'target_1',
      before: { role: 'moderator', grantedBy: 'actor_0' },
    });
  });

  it('does not write audit when revoke finds no row', async () => {
    deleteRole.mockResolvedValue(undefined);
    await service.revokeRole({
      targetUserId: 'target_1',
      role: 'moderator',
      actorId: 'actor_1',
    });
    expect(write).not.toHaveBeenCalled();
  });
});
