import { Test } from '@nestjs/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { DRIZZLE } from '../../db/db.constants';
import { AuthzService } from './authz.service';

function createMockDb(selectResults: unknown[][]) {
  let selectCall = 0;
  const db = {
    select: vi.fn(() => ({
      from: vi.fn(() => ({
        where: vi.fn(() => ({
          limit: vi.fn(async () => {
            const rows = selectResults[selectCall] ?? [];
            selectCall += 1;
            return rows;
          }),
        })),
      })),
    })),
  };
  return db;
}

describe('AuthzService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('treats verified teacher profile as satisfying teacher role', async () => {
    const db = createMockDb([[{ status: 'verified' }]]);
    const moduleRef = await Test.createTestingModule({
      providers: [AuthzService, { provide: DRIZZLE, useValue: { db } }],
    }).compile();
    const authz = moduleRef.get(AuthzService);

    await expect(authz.satisfiesRoleRequirement('user_1', 'teacher')).resolves.toBe(true);
  });

  it('rejects teacher role when profile is not verified', async () => {
    const db = createMockDb([[{ status: 'pending' }]]);
    const moduleRef = await Test.createTestingModule({
      providers: [AuthzService, { provide: DRIZZLE, useValue: { db } }],
    }).compile();
    const authz = moduleRef.get(AuthzService);

    await expect(authz.satisfiesRoleRequirement('user_1', 'teacher')).resolves.toBe(false);
  });

  it('allows moderator when user has super_admin role', async () => {
    const db = {
      select: vi.fn(() => ({
        from: vi.fn(() => ({
          where: vi.fn(async () => [{ role: 'super_admin' }]),
        })),
      })),
    };
    const moduleRef = await Test.createTestingModule({
      providers: [AuthzService, { provide: DRIZZLE, useValue: { db } }],
    }).compile();
    const authz = moduleRef.get(AuthzService);

    await expect(authz.satisfiesRoleRequirement('user_1', 'moderator')).resolves.toBe(true);
  });

  it('requires super_admin row for super_admin role', async () => {
    const db = createMockDb([[]]);
    const moduleRef = await Test.createTestingModule({
      providers: [AuthzService, { provide: DRIZZLE, useValue: { db } }],
    }).compile();
    const authz = moduleRef.get(AuthzService);

    await expect(authz.satisfiesRoleRequirement('user_1', 'super_admin')).resolves.toBe(false);
  });
});
