import { beforeEach, describe, expect, it, vi } from 'vitest';

import { AdminAuditLogService } from './admin-audit-log.service';
import { encodeCursor } from '../http/cursor-pagination';
import type { AuditLogRow } from '../audit/audit.repository';
import type { AuditService } from '../audit/audit.service';

function row(overrides: Partial<AuditLogRow> = {}): AuditLogRow {
  return {
    id: 1,
    actorId: 'actor-1',
    action: 'admin.role.grant',
    targetType: 'user',
    targetId: '01932f5a-0000-7000-8000-000000000002',
    before: { roles: ['student'] },
    after: { roles: ['student', 'moderator'] },
    ipHash: 'hash',
    createdAt: new Date('2026-08-01T00:00:00Z'),
    ...overrides,
  };
}

describe('AdminAuditLogService', () => {
  let audit: AuditService;
  let service: AdminAuditLogService;

  beforeEach(() => {
    audit = { list: vi.fn() } as unknown as AuditService;
    service = new AdminAuditLogService(audit);
  });

  it('serialises the bigserial id as a string, not a JSON number', async () => {
    vi.mocked(audit.list).mockResolvedValue([row({ id: 123456789012345 })]);

    const page = await service.list({ limit: 20 });

    expect(page.data[0]?.id).toBe('123456789012345');
    expect(typeof page.data[0]?.id).toBe('string');
  });

  it('passes targetType/actorId filters through, newest first, and requests limit+1', async () => {
    vi.mocked(audit.list).mockResolvedValue([row({ id: 2 }), row({ id: 1 })]);

    await service.list({ targetType: 'user', actorId: 'actor-1', limit: 20 });

    expect(audit.list).toHaveBeenCalledWith({
      targetType: 'user',
      actorId: 'actor-1',
      limit: 21,
      beforeId: undefined,
    });
  });

  it('decodes a cursor and reports hasMore when more rows exist than the limit', async () => {
    vi.mocked(audit.list).mockResolvedValue([row({ id: 3 }), row({ id: 2 }), row({ id: 1 })]);

    const page = await service.list({ limit: 2 });

    expect(page.data).toHaveLength(2);
    expect(page.meta.hasMore).toBe(true);
    expect(page.meta.nextCursor).toBeDefined();
  });

  it('rejects a well-formed cursor with the wrong payload shape with VALIDATION_FAILED', async () => {
    const cursor = encodeCursor({ notId: 'wrong-field' });

    await expect(service.list({ limit: 20, cursor })).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
    });
  });
});
