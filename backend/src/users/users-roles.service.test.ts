import { beforeEach, describe, expect, it, vi } from 'vitest';

import { AuditService } from '../audit/audit.service';
import type { DbClient } from '../db/client';
import { UsersRolesRepository } from './users-roles.repository';
import { UsersRolesService } from './users-roles.service';

describe('UsersRolesService', () => {
  const findRole = vi.fn();
  const insertRole = vi.fn();
  const deleteRole = vi.fn();
  const listRolesByUser = vi.fn();
  const lockSuperAdminRoles = vi.fn();
  const unverifyTeacherProfile = vi.fn();
  const write = vi.fn(async () => undefined);
  const writeFromRequest = vi.fn(async () => undefined);
  const transaction = vi.fn(async (fn: (tx: object) => Promise<unknown>) => fn({}));

  let service: UsersRolesService;

  beforeEach(() => {
    findRole.mockReset();
    insertRole.mockReset();
    deleteRole.mockReset();
    listRolesByUser.mockReset();
    lockSuperAdminRoles.mockReset();
    lockSuperAdminRoles.mockResolvedValue([]);
    unverifyTeacherProfile.mockReset();
    unverifyTeacherProfile.mockResolvedValue(undefined);
    write.mockReset();
    writeFromRequest.mockReset();
    transaction.mockReset();
    transaction.mockImplementation(async (fn) => fn({}));

    service = new UsersRolesService(
      { db: { transaction } } as unknown as DbClient,
      {
        findRole,
        insertRole,
        deleteRole,
        listRolesByUser,
        lockSuperAdminRoles,
        unverifyTeacherProfile,
      } as unknown as UsersRolesRepository,
      { write, writeFromRequest } as unknown as AuditService,
    );
  });

  describe('listRoles', () => {
    it('returns an empty array for a user with no user_roles rows', async () => {
      listRolesByUser.mockResolvedValue([]);

      const roles = await service.listRoles('target_1');

      expect(roles).toEqual([]);
      expect(listRolesByUser).toHaveBeenCalledWith('target_1');
    });

    it('returns every role value for a user with multiple rows', async () => {
      listRolesByUser.mockResolvedValue([
        { userId: 'target_1', role: 'student', grantedBy: null, grantedAt: new Date() },
        { userId: 'target_1', role: 'teacher', grantedBy: 'actor_1', grantedAt: new Date() },
      ]);

      const roles = await service.listRoles('target_1');

      expect(roles).toEqual(['student', 'teacher']);
    });

    it('does not write audit for a read', async () => {
      listRolesByUser.mockResolvedValue([]);

      await service.listRoles('target_1');

      expect(write).not.toHaveBeenCalled();
      expect(writeFromRequest).not.toHaveBeenCalled();
      expect(transaction).not.toHaveBeenCalled();
    });
  });

  it('grants a role and writes role.granted audit entry in one transaction', async () => {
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

    expect(transaction).toHaveBeenCalledTimes(1);
    expect(row.role).toBe('moderator');
    expect(insertRole).toHaveBeenCalledWith(
      {
        userId: 'target_1',
        role: 'moderator',
        grantedBy: 'actor_1',
      },
      {},
    );
    expect(write).toHaveBeenCalledWith(
      {
        actorId: 'actor_1',
        action: 'role.granted',
        targetType: 'user',
        targetId: 'target_1',
        after: { role: 'moderator', grantedBy: 'actor_1' },
      },
      {},
    );
  });

  it('revokes a role and writes role.revoked audit entry in one transaction', async () => {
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

    expect(transaction).toHaveBeenCalledTimes(1);
    expect(removed?.role).toBe('moderator');
    expect(write).toHaveBeenCalledWith(
      {
        actorId: 'actor_1',
        action: 'role.revoked',
        targetType: 'user',
        targetId: 'target_1',
        before: { role: 'moderator', grantedBy: 'actor_0' },
      },
      {},
    );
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

  it('does not lock super_admin rows for a non-super_admin revoke', async () => {
    deleteRole.mockResolvedValue({
      userId: 'target_1',
      role: 'moderator',
      grantedBy: 'actor_0',
      grantedAt: new Date(),
    });

    await service.revokeRole({ targetUserId: 'target_1', role: 'moderator', actorId: 'actor_1' });

    expect(lockSuperAdminRoles).not.toHaveBeenCalled();
  });

  it('rejects revoking super_admin from the only holder with CANNOT_REMOVE_LAST_SUPER_ADMIN, and never deletes', async () => {
    lockSuperAdminRoles.mockResolvedValue([
      { userId: 'target_1', role: 'super_admin', grantedBy: 'actor_0', grantedAt: new Date() },
    ]);

    await expect(
      service.revokeRole({ targetUserId: 'target_1', role: 'super_admin', actorId: 'actor_1' }),
    ).rejects.toMatchObject({ code: 'CANNOT_REMOVE_LAST_SUPER_ADMIN' });

    expect(deleteRole).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
  });

  it('allows revoking super_admin from one of several holders', async () => {
    lockSuperAdminRoles.mockResolvedValue([
      { userId: 'target_1', role: 'super_admin', grantedBy: 'actor_0', grantedAt: new Date() },
      {
        userId: 'other_super_admin',
        role: 'super_admin',
        grantedBy: 'actor_0',
        grantedAt: new Date(),
      },
    ]);
    deleteRole.mockResolvedValue({
      userId: 'target_1',
      role: 'super_admin',
      grantedBy: 'actor_0',
      grantedAt: new Date(),
    });

    const removed = await service.revokeRole({
      targetUserId: 'target_1',
      role: 'super_admin',
      actorId: 'actor_1',
    });

    expect(removed?.userId).toBe('target_1');
    expect(deleteRole).toHaveBeenCalled();
  });

  it('is still an idempotent no-op when the target does not hold super_admin, even as the sole holder overall', async () => {
    lockSuperAdminRoles.mockResolvedValue([
      { userId: 'someone_else', role: 'super_admin', grantedBy: 'actor_0', grantedAt: new Date() },
    ]);
    deleteRole.mockResolvedValue(undefined);

    const removed = await service.revokeRole({
      targetUserId: 'target_1',
      role: 'super_admin',
      actorId: 'actor_1',
    });

    expect(removed).toBeUndefined();
    expect(write).not.toHaveBeenCalled();
  });

  it('revoking teacher un-verifies a verified profile and flags req.auditAfterExtra for the demotion', async () => {
    deleteRole.mockResolvedValue({
      userId: 'target_1',
      role: 'teacher',
      grantedBy: 'actor_0',
      grantedAt: new Date(),
    });
    unverifyTeacherProfile.mockResolvedValue({
      userId: 'target_1',
      status: 'none',
      verifiedAt: null,
      verifiedBy: null,
    });
    const req = { knowHubUserId: 'actor_1' } as Parameters<typeof service.revokeRole>[0]['req'];

    const removed = await service.revokeRole({
      targetUserId: 'target_1',
      role: 'teacher',
      actorId: 'actor_1',
      req,
    });

    expect(removed?.role).toBe('teacher');
    expect(unverifyTeacherProfile).toHaveBeenCalledWith('target_1', {});
    expect(req?.auditAfterExtra).toEqual({ teacherProfileStatus: 'none' });
  });

  it('does not touch req.auditAfterExtra when the teacher profile was never verified', async () => {
    deleteRole.mockResolvedValue({
      userId: 'target_1',
      role: 'teacher',
      grantedBy: 'actor_0',
      grantedAt: new Date(),
    });
    unverifyTeacherProfile.mockResolvedValue(undefined);
    const req = { knowHubUserId: 'actor_1' } as Parameters<typeof service.revokeRole>[0]['req'];

    await service.revokeRole({
      targetUserId: 'target_1',
      role: 'teacher',
      actorId: 'actor_1',
      req,
    });

    expect(req?.auditAfterExtra).toBeUndefined();
  });

  it('does not call unverifyTeacherProfile for a non-teacher revoke', async () => {
    deleteRole.mockResolvedValue({
      userId: 'target_1',
      role: 'moderator',
      grantedBy: 'actor_0',
      grantedAt: new Date(),
    });

    await service.revokeRole({ targetUserId: 'target_1', role: 'moderator', actorId: 'actor_1' });

    expect(unverifyTeacherProfile).not.toHaveBeenCalled();
  });

  it('does not call unverifyTeacherProfile on an idempotent no-op revoke of an absent teacher role', async () => {
    deleteRole.mockResolvedValue(undefined);

    await service.revokeRole({ targetUserId: 'target_1', role: 'teacher', actorId: 'actor_1' });

    expect(unverifyTeacherProfile).not.toHaveBeenCalled();
  });
});
