import { beforeEach, describe, expect, it, vi } from 'vitest';

import { AuditRepository } from './audit.repository';
import { AuditService } from './audit.service';

describe('AuditService', () => {
  const insert = vi.fn(async () => undefined);

  beforeEach(() => {
    insert.mockClear();
  });

  it('delegates writes to the repository', async () => {
    const service = new AuditService({ insert } as unknown as AuditRepository);
    await service.write({
      actorId: 'actor_1',
      action: 'role.granted',
      targetType: 'user',
      targetId: 'target_1',
      after: { role: 'moderator' },
    });

    expect(insert).toHaveBeenCalledWith(
      {
        actorId: 'actor_1',
        action: 'role.granted',
        targetType: 'user',
        targetId: 'target_1',
        after: { role: 'moderator' },
      },
      undefined,
    );
  });
});
