import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { NotificationsInboxRepository } from './notifications-inbox.repository';
import { NotificationsProducer } from './notifications-producer.service';

/**
 * `NotificationsProducer.create` is the only writer of `notifications` rows
 * (docs/04-DATA-MODEL.md § 9). The DB column is a bare `jsonb` with no CHECK constraint
 * — "IDs and counts only, never a sentence" is enforced HERE, by re-parsing the draft
 * through `notificationSchema` before the repository insert ever runs. Mocked repository
 * — the shape gate under test does not touch Postgres, `notifications-inbox.controller
 * .integration.test.ts` proves the real insert.
 */
describe('NotificationsProducer.create', () => {
  let repository: NotificationsInboxRepository;
  let producer: NotificationsProducer;

  beforeEach(() => {
    repository = { insert: vi.fn() } as unknown as NotificationsInboxRepository;
    producer = new NotificationsProducer(repository);
  });

  it('inserts a valid content.approved notification with an IDs-only payload', async () => {
    vi.mocked(repository.insert).mockResolvedValue({
      id: 'notif-1',
      userId: 'user-1',
      type: 'content.approved',
      payload: { targetType: 'content', targetId: '11111111-1111-4111-8111-111111111111' },
      readAt: null,
      createdAt: new Date('2026-08-29T00:00:00Z'),
    });

    const result = await producer.create({
      userId: 'user-1',
      type: 'content.approved',
      payload: { targetType: 'content', targetId: '11111111-1111-4111-8111-111111111111' },
    });

    expect(result.id).toBe('notif-1');
    expect(repository.insert).toHaveBeenCalledWith({
      userId: 'user-1',
      type: 'content.approved',
      payload: { targetType: 'content', targetId: '11111111-1111-4111-8111-111111111111' },
    });
  });

  it('inserts a valid application.rejected notification', async () => {
    vi.mocked(repository.insert).mockResolvedValue({
      id: 'notif-2',
      userId: 'user-2',
      type: 'application.rejected',
      payload: { applicationId: '22222222-2222-4222-8222-222222222222' },
      readAt: null,
      createdAt: new Date('2026-08-29T00:00:00Z'),
    });

    const result = await producer.create({
      userId: 'user-2',
      type: 'application.rejected',
      payload: { applicationId: '22222222-2222-4222-8222-222222222222' },
    });

    expect(result.id).toBe('notif-2');
  });

  it('rejects a payload carrying a prose field — VALIDATION_FAILED, no insert', async () => {
    await expect(
      producer.create({
        userId: 'user-1',
        type: 'content.rejected',
        payload: {
          targetType: 'content',
          targetId: '11111111-1111-4111-8111-111111111111',
          // A stray display-text field — exactly what `z.strictObject` exists to catch
          // (docs/04-DATA-MODEL.md § 9: "IDs and counts only, never a sentence").
          message: 'Your post was rejected because it needs more sources.',
        } as never,
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(repository.insert).not.toHaveBeenCalled();
  });

  it('rejects a payload with the wrong shape for its type — VALIDATION_FAILED, no insert', async () => {
    await expect(
      producer.create({
        userId: 'user-1',
        // `application.approved` payload is `{ applicationId }`, not `{ targetType,
        // targetId }` — the `content.*` shape used here on purpose.
        type: 'application.approved',
        payload: {
          targetType: 'content',
          targetId: '11111111-1111-4111-8111-111111111111',
        } as never,
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(repository.insert).not.toHaveBeenCalled();
  });
});
