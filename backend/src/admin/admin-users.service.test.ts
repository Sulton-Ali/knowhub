import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Request } from 'express';

import { AdminUsersService } from './admin-users.service';
import type { AdminUserBaseRow, AdminUsersRepository } from './admin-users.repository';
import type { UsersRolesService } from '../users/users-roles.service';

function baseRow(overrides: Partial<AdminUserBaseRow> = {}): AdminUserBaseRow {
  return {
    userId: 'user-1',
    email: 'user1@example.com',
    name: 'User One',
    firstName: 'User',
    lastName: 'One',
    status: 'active',
    createdAt: new Date('2026-08-01T00:00:00Z'),
    ...overrides,
  };
}

function fakeReq(): Request {
  return { ip: '127.0.0.1', ips: [], knowHubUserId: 'actor-1' } as unknown as Request;
}

describe('AdminUsersService', () => {
  let repository: AdminUsersRepository;
  let rolesService: UsersRolesService;
  let service: AdminUsersService;

  beforeEach(() => {
    repository = {
      listUsers: vi.fn(),
      findBaseUserById: vi.fn(),
      listRolesForUserIds: vi.fn(),
      listRolesForUserId: vi.fn(),
    } as unknown as AdminUsersRepository;
    rolesService = {
      grantRole: vi.fn(),
      revokeRole: vi.fn(),
    } as unknown as UsersRolesService;
    service = new AdminUsersService(repository, rolesService);
  });

  describe('grantRole', () => {
    it('rejects with NOT_FOUND when the target user does not exist', async () => {
      vi.mocked(repository.findBaseUserById).mockResolvedValue(undefined);

      await expect(
        service.grantRole(fakeReq(), 'actor-1', 'user-404', 'moderator'),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
      expect(rolesService.grantRole).not.toHaveBeenCalled();
    });

    it('sets req.auditBefore to the role SET before granting, and returns the role SET after', async () => {
      vi.mocked(repository.findBaseUserById).mockResolvedValue(baseRow());
      vi.mocked(repository.listRolesForUserId)
        .mockResolvedValueOnce(['student'])
        .mockResolvedValueOnce(['student', 'moderator']);
      vi.mocked(rolesService.grantRole).mockResolvedValue({
        userId: 'user-1',
        role: 'moderator',
        grantedBy: 'actor-1',
        grantedAt: new Date(),
      });

      const req = fakeReq();
      const result = await service.grantRole(req, 'actor-1', 'user-1', 'moderator');

      expect(req.auditBefore).toEqual({ roles: ['student'] });
      expect(rolesService.grantRole).toHaveBeenCalledWith({
        targetUserId: 'user-1',
        role: 'moderator',
        actorId: 'actor-1',
        req,
      });
      expect(result.roles).toEqual(['student', 'moderator']);
    });
  });

  describe('revokeRole', () => {
    it("rejects self-revocation of the caller's own super_admin role with CANNOT_REVOKE_OWN_SUPER_ADMIN, and does not mutate", async () => {
      vi.mocked(repository.findBaseUserById).mockResolvedValue(baseRow({ userId: 'actor-1' }));

      await expect(
        service.revokeRole(fakeReq(), 'actor-1', 'actor-1', 'super_admin'),
      ).rejects.toMatchObject({ code: 'CANNOT_REVOKE_OWN_SUPER_ADMIN' });
      expect(rolesService.revokeRole).not.toHaveBeenCalled();
      expect(repository.listRolesForUserId).not.toHaveBeenCalled();
    });

    it('allows revoking a different role from yourself', async () => {
      vi.mocked(repository.findBaseUserById).mockResolvedValue(baseRow({ userId: 'actor-1' }));
      vi.mocked(repository.listRolesForUserId)
        .mockResolvedValueOnce(['student', 'moderator', 'super_admin'])
        .mockResolvedValueOnce(['student', 'super_admin']);
      vi.mocked(rolesService.revokeRole).mockResolvedValue(undefined);

      const result = await service.revokeRole(fakeReq(), 'actor-1', 'actor-1', 'moderator');

      expect(rolesService.revokeRole).toHaveBeenCalledWith(
        expect.objectContaining({ targetUserId: 'actor-1', role: 'moderator', actorId: 'actor-1' }),
      );
      expect(result.roles).toEqual(['student', 'super_admin']);
    });

    it('allows revoking super_admin from a DIFFERENT user', async () => {
      vi.mocked(repository.findBaseUserById).mockResolvedValue(baseRow({ userId: 'user-2' }));
      vi.mocked(repository.listRolesForUserId)
        .mockResolvedValueOnce(['student', 'super_admin'])
        .mockResolvedValueOnce(['student']);
      vi.mocked(rolesService.revokeRole).mockResolvedValue(undefined);

      const result = await service.revokeRole(fakeReq(), 'actor-1', 'user-2', 'super_admin');

      expect(rolesService.revokeRole).toHaveBeenCalled();
      expect(result.roles).toEqual(['student']);
    });

    it('rejects with NOT_FOUND when the target user does not exist', async () => {
      vi.mocked(repository.findBaseUserById).mockResolvedValue(undefined);

      await expect(
        service.revokeRole(fakeReq(), 'actor-1', 'user-404', 'moderator'),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
      expect(rolesService.revokeRole).not.toHaveBeenCalled();
    });
  });

  describe('listUsers', () => {
    it('merges roles onto each base row', async () => {
      vi.mocked(repository.listUsers).mockResolvedValue([
        baseRow({ userId: 'user-1' }),
        baseRow({ userId: 'user-2', email: 'user2@example.com' }),
      ]);
      vi.mocked(repository.listRolesForUserIds).mockResolvedValue([
        { userId: 'user-1', role: 'student' },
        { userId: 'user-1', role: 'teacher' },
        { userId: 'user-2', role: 'student' },
      ]);

      const page = await service.listUsers({ limit: 20 });

      expect(page.data).toHaveLength(2);
      expect(page.data.find((u) => u.id === 'user-1')?.roles).toEqual(['student', 'teacher']);
      expect(page.data.find((u) => u.id === 'user-2')?.roles).toEqual(['student']);
    });
  });
});
