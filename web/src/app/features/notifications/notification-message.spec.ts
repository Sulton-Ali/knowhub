import type { Notification } from '@knowhub/contracts';
import { describe, expect, it } from 'vitest';

import { resolveNotificationMessage } from './notification-message';

function notification(overrides: Partial<Notification> & Pick<Notification, 'type'>): Notification {
  const base = {
    id: '0192b2e0-0000-7000-8000-000000000f01',
    readAt: null,
    createdAt: '2026-08-20T10:00:00.000Z',
  };
  switch (overrides.type) {
    case 'content.approved':
    case 'content.rejected':
    case 'content.changes_requested':
      return {
        ...base,
        payload: { targetType: 'content', targetId: '0192b2e0-0000-7000-8000-000000000f02' },
        ...overrides,
      } as Notification;
    case 'application.approved':
    case 'application.rejected':
      return {
        ...base,
        payload: { applicationId: '0192b2e0-0000-7000-8000-000000000f03' },
        ...overrides,
      } as Notification;
  }
}

describe('resolveNotificationMessage', () => {
  it('carries the raw targetType for every content.* type, never a pre-baked sentence', () => {
    for (const type of [
      'content.approved',
      'content.rejected',
      'content.changes_requested',
    ] as const) {
      const message = resolveNotificationMessage(notification({ type }));
      expect(message.key).toBe(`notifications.message.${type}`);
      expect(message.targetType).toBe('content');
    }
  });

  it('carries no targetType for application.* types — their payload has none', () => {
    for (const type of ['application.approved', 'application.rejected'] as const) {
      const message = resolveNotificationMessage(notification({ type }));
      expect(message.key).toBe(`notifications.message.${type}`);
      expect(message.targetType).toBeUndefined();
    }
  });

  it('reflects the payload targetType exactly, not always "content"', () => {
    const message = resolveNotificationMessage(
      notification({
        type: 'content.rejected',
        payload: { targetType: 'library_item', targetId: '0192b2e0-0000-7000-8000-000000000f04' },
      }),
    );
    expect(message.targetType).toBe('library_item');
  });
});
