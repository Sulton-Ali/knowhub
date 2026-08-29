import { describe, expect, it } from 'vitest';

import {
  markNotificationReadRequestSchema,
  meNotificationsQuerySchema,
  notificationSchema,
} from '../src/index.js';

const notificationId = '01927e1a-0000-7000-8000-000000000060';
const targetId = '01927e1a-0000-7000-8000-000000000061';
const applicationId = '01927e1a-0000-7000-8000-000000000062';

describe('notificationSchema', () => {
  it('parses an unread content.approved notification', () => {
    const parsed = notificationSchema.safeParse({
      id: notificationId,
      type: 'content.approved',
      payload: { targetType: 'content', targetId },
      readAt: null,
      createdAt: '2026-08-29T09:00:00Z',
    });
    expect(parsed.success).toBe(true);
  });

  it('parses a read content.changes_requested notification', () => {
    const parsed = notificationSchema.safeParse({
      id: notificationId,
      type: 'content.changes_requested',
      payload: { targetType: 'path', targetId },
      readAt: '2026-08-29T10:00:00Z',
      createdAt: '2026-08-29T09:00:00Z',
    });
    expect(parsed.success).toBe(true);
  });

  it('parses an application.rejected notification', () => {
    const parsed = notificationSchema.safeParse({
      id: notificationId,
      type: 'application.rejected',
      payload: { applicationId },
      readAt: null,
      createdAt: '2026-08-29T09:00:00Z',
    });
    expect(parsed.success).toBe(true);
  });

  it('rejects a content.* type carrying an application.* payload shape', () => {
    const parsed = notificationSchema.safeParse({
      id: notificationId,
      type: 'content.approved',
      payload: { applicationId },
      readAt: null,
      createdAt: '2026-08-29T09:00:00Z',
    });
    expect(parsed.success).toBe(false);
  });

  it('rejects a payload containing prose — IDs and counts only, never a sentence', () => {
    const parsed = notificationSchema.safeParse({
      id: notificationId,
      type: 'content.approved',
      payload: { targetType: 'content', targetId, message: 'Your content was approved!' },
      readAt: null,
      createdAt: '2026-08-29T09:00:00Z',
    });
    expect(parsed.success).toBe(false);
  });

  it('rejects an unrecognised type', () => {
    const parsed = notificationSchema.safeParse({
      id: notificationId,
      type: 'content.deleted',
      payload: { targetType: 'content', targetId },
      readAt: null,
      createdAt: '2026-08-29T09:00:00Z',
    });
    expect(parsed.success).toBe(false);
  });
});

describe('meNotificationsQuerySchema', () => {
  it('accepts an empty query', () => {
    expect(meNotificationsQuerySchema.safeParse({}).success).toBe(true);
  });

  it('parses unreadOnly=true from a query string value', () => {
    const parsed = meNotificationsQuerySchema.parse({ unreadOnly: 'true' });
    expect(parsed.unreadOnly).toBe(true);
  });

  it('parses unreadOnly=false as false, not the naive Boolean("false") === true bug', () => {
    const parsed = meNotificationsQuerySchema.parse({ unreadOnly: 'false' });
    expect(parsed.unreadOnly).toBe(false);
  });
});

describe('markNotificationReadRequestSchema', () => {
  it('accepts an empty body', () => {
    expect(markNotificationReadRequestSchema.safeParse({}).success).toBe(true);
  });

  it('rejects an unexpected field', () => {
    expect(markNotificationReadRequestSchema.safeParse({ readAt: null }).success).toBe(false);
  });
});
