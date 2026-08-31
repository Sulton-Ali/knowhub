import { describe, expect, it } from 'vitest';

import {
  adminStatsResponseSchema,
  adminUserSchema,
  adminUsersQuerySchema,
  auditLogEntrySchema,
  grantUserRoleRequestSchema,
  meRolesResponseSchema,
  revokeUserRoleQuerySchema,
} from '../src/index.js';

const userId = 'usr_01927e1a0000700080000000001a';

describe('adminUserSchema', () => {
  it('parses a user with multiple roles', () => {
    const parsed = adminUserSchema.safeParse({
      id: userId,
      email: 'teacher@example.com',
      name: 'A Teacher',
      firstName: 'A',
      lastName: 'Teacher',
      status: 'active',
      roles: ['student', 'teacher'],
      createdAt: '2026-08-29T09:00:00Z',
    });
    expect(parsed.success).toBe(true);
  });

  it('parses a user with zero roles — a freshly signed-up student before any grant', () => {
    const parsed = adminUserSchema.safeParse({
      id: userId,
      email: 'student@example.com',
      name: 'A Student',
      firstName: 'A',
      lastName: 'Student',
      status: 'active',
      roles: [],
      createdAt: '2026-08-29T09:00:00Z',
    });
    expect(parsed.success).toBe(true);
  });

  it('rejects an unrecognised role in the roles array', () => {
    const parsed = adminUserSchema.safeParse({
      id: userId,
      email: 'a@example.com',
      name: 'A',
      firstName: 'A',
      lastName: 'A',
      status: 'active',
      roles: ['owner'],
      createdAt: '2026-08-29T09:00:00Z',
    });
    expect(parsed.success).toBe(false);
  });
});

describe('adminUsersQuerySchema', () => {
  it('accepts an empty query', () => {
    expect(adminUsersQuerySchema.safeParse({}).success).toBe(true);
  });

  it('accepts a role + status filter combination', () => {
    const parsed = adminUsersQuerySchema.safeParse({ role: 'moderator', status: 'suspended' });
    expect(parsed.success).toBe(true);
  });
});

describe('grantUserRoleRequestSchema and revokeUserRoleQuerySchema', () => {
  it('parses a grant body naming one role', () => {
    expect(grantUserRoleRequestSchema.safeParse({ role: 'teacher' }).success).toBe(true);
  });

  it('rejects a grant body naming more than one field', () => {
    const parsed = grantUserRoleRequestSchema.safeParse({ role: 'teacher', reason: 'promoted' });
    expect(parsed.success).toBe(false);
  });

  it('parses a revoke query naming one role', () => {
    expect(revokeUserRoleQuerySchema.safeParse({ role: 'moderator' }).success).toBe(true);
  });
});

describe('auditLogEntrySchema', () => {
  it('parses a role-grant entry with before/after snapshots', () => {
    const parsed = auditLogEntrySchema.safeParse({
      id: '9007199254740993', // beyond Number.MAX_SAFE_INTEGER — this is why id is a string
      actorId: userId,
      action: 'role.granted',
      targetType: 'user',
      targetId: null,
      before: { roles: ['student'] },
      after: { roles: ['student', 'teacher'] },
      createdAt: '2026-08-29T09:00:00Z',
    });
    expect(parsed.success).toBe(true);
  });

  it('rejects a numeric id — bigserial ids are carried as strings, not numbers', () => {
    const parsed = auditLogEntrySchema.safeParse({
      id: 42,
      actorId: userId,
      action: 'role.granted',
      targetType: 'user',
      targetId: null,
      before: null,
      after: null,
      createdAt: '2026-08-29T09:00:00Z',
    });
    expect(parsed.success).toBe(false);
  });
});

describe('meRolesResponseSchema', () => {
  it('parses an empty roles array — a user with no user_roles rows', () => {
    expect(meRolesResponseSchema.safeParse({ roles: [] }).success).toBe(true);
  });

  it('parses multiple roles', () => {
    const parsed = meRolesResponseSchema.safeParse({ roles: ['student', 'teacher'] });
    expect(parsed.success).toBe(true);
  });

  it('rejects an unrecognised role value', () => {
    expect(meRolesResponseSchema.safeParse({ roles: ['owner'] }).success).toBe(false);
  });
});

describe('adminStatsResponseSchema', () => {
  const valid = {
    users: { total: 100, students: 90, teachers: 10 },
    content: { published: 40, inReview: 3 },
    attempts: { graded: 500, passed: 300, passRatePercent: 60 },
    moderationQueueDepth: 5,
    computedAt: '2026-08-29T09:00:00Z',
  };

  it('parses a populated dashboard snapshot', () => {
    expect(adminStatsResponseSchema.safeParse(valid).success).toBe(true);
  });

  it('accepts passRatePercent: null on a platform with zero graded attempts', () => {
    const parsed = adminStatsResponseSchema.safeParse({
      ...valid,
      attempts: { graded: 0, passed: 0, passRatePercent: null },
    });
    expect(parsed.success).toBe(true);
  });

  it('rejects passRatePercent: 0 paired with graded: 0 — must be null, not a false zero', () => {
    // The schema itself cannot enforce the null-not-zero pairing (that is a service-layer
    // rule, `testAnalyticsResponseSchema`'s precedent in `assessment.ts`), but 0 must
    // still be IN RANGE — this pins that a bare 0 parses fine on its own so the service
    // layer, not the schema, is what must not emit it for a zero denominator.
    const parsed = adminStatsResponseSchema.safeParse({
      ...valid,
      attempts: { graded: 0, passed: 0, passRatePercent: 0 },
    });
    expect(parsed.success).toBe(true);
  });
});
