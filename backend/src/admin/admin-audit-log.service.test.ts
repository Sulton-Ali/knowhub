import { beforeEach, describe, expect, it, vi } from 'vitest';

import { AdminAuditLogService } from './admin-audit-log.service';
import { encodeCursor } from '../http/cursor-pagination';
import type { AuditLogRow } from '../audit/audit.repository';
import type { AuditService } from '../audit/audit.service';

function row(overrides: Partial<AuditLogRow> = {}): AuditLogRow {
  return {
    id: 1n,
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
    vi.mocked(audit.list).mockResolvedValue([row({ id: 123456789012345n })]);

    const page = await service.list({ limit: 20 });

    expect(page.data[0]?.id).toBe('123456789012345');
    expect(typeof page.data[0]?.id).toBe('string');
  });

  it('round-trips an id past Number.MAX_SAFE_INTEGER through the cursor without precision loss', async () => {
    const hugeId = 9_223_372_036_854_775_800n; // near bigint's int64 ceiling, well past 2^53
    // Two rows so the service's own `limit + 1` convention reports `hasMore` and hands
    // back a `nextCursor` built from the FIRST (kept) row — `hugeId` itself.
    vi.mocked(audit.list).mockResolvedValue([row({ id: hugeId }), row({ id: hugeId - 1n })]);

    const page = await service.list({ limit: 1 });
    expect(page.data[0]?.id).toBe(hugeId.toString());
    const cursor = page.meta.nextCursor!;

    vi.mocked(audit.list).mockClear();
    vi.mocked(audit.list).mockResolvedValue([]);
    await service.list({ limit: 1, cursor });

    expect(audit.list).toHaveBeenCalledWith(expect.objectContaining({ beforeId: hugeId }));
  });

  it('passes targetType/actorId filters through, newest first, and requests limit+1', async () => {
    vi.mocked(audit.list).mockResolvedValue([row({ id: 2n }), row({ id: 1n })]);

    await service.list({ targetType: 'user', actorId: 'actor-1', limit: 20 });

    expect(audit.list).toHaveBeenCalledWith({
      targetType: 'user',
      actorId: 'actor-1',
      limit: 21,
      beforeId: undefined,
    });
  });

  it('decodes a cursor and reports hasMore when more rows exist than the limit', async () => {
    vi.mocked(audit.list).mockResolvedValue([row({ id: 3n }), row({ id: 2n }), row({ id: 1n })]);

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

  it('rejects a fractional cursor id (e.g. "1.5") with VALIDATION_FAILED rather than passing it to Postgres', async () => {
    const cursor = encodeCursor({ id: '1.5' });

    await expect(service.list({ limit: 20, cursor })).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
    });
    expect(audit.list).not.toHaveBeenCalled();
  });

  it('rejects a cursor id past int8/bigint ceiling with VALIDATION_FAILED rather than passing it to Postgres', async () => {
    const pastInt8Max = '9223372036854775808'; // int8 max (9223372036854775807) + 1
    const cursor = encodeCursor({ id: pastInt8Max });

    await expect(service.list({ limit: 20, cursor })).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
    });
    expect(audit.list).not.toHaveBeenCalled();
  });
});
