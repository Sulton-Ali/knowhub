import { describe, expect, it, vi } from 'vitest';

import { parseNotificationsPage } from './parse-notifications-page';

const VALID_ROW = {
  id: '0192b2e0-0000-7000-8000-000000000e01',
  type: 'content.approved',
  readAt: null,
  createdAt: '2026-08-20T10:00:00.000Z',
  payload: { targetType: 'content', targetId: '0192b2e0-0000-7000-8000-000000000e02' },
};

const ANOTHER_VALID_ROW = {
  id: '0192b2e0-0000-7000-8000-000000000e03',
  type: 'application.rejected',
  readAt: '2026-08-19T00:00:00.000Z',
  createdAt: '2026-08-18T00:00:00.000Z',
  payload: { applicationId: '0192b2e0-0000-7000-8000-000000000e04' },
};

const BOGUS_TYPE_ROW = {
  id: '0192b2e0-0000-7000-8000-000000000e05',
  type: 'content.flagged_for_something_this_build_does_not_know',
  readAt: null,
  createdAt: '2026-08-20T10:00:00.000Z',
  payload: { targetType: 'content', targetId: '0192b2e0-0000-7000-8000-000000000e06' },
};

describe('parseNotificationsPage', () => {
  it('parses a page of entirely valid rows unchanged', () => {
    const page = parseNotificationsPage({
      data: [VALID_ROW, ANOTHER_VALID_ROW],
      meta: { hasMore: false },
    });

    expect(page.data).toHaveLength(2);
    expect(page.data[0]?.id).toBe(VALID_ROW.id);
    expect(page.data[1]?.id).toBe(ANOTHER_VALID_ROW.id);
  });

  it('drops a row with an unrecognized type instead of failing the whole page', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const page = parseNotificationsPage({
      data: [VALID_ROW, BOGUS_TYPE_ROW, ANOTHER_VALID_ROW],
      meta: { hasMore: false },
    });

    expect(page.data).toHaveLength(2);
    expect(page.data.map((n) => n.id)).toEqual([VALID_ROW.id, ANOTHER_VALID_ROW.id]);
    expect(warn).toHaveBeenCalledTimes(1);

    warn.mockRestore();
  });

  it('returns an empty data array, not a thrown error, when every row is unrecognized', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const page = parseNotificationsPage({ data: [BOGUS_TYPE_ROW], meta: { hasMore: true } });

    expect(page.data).toEqual([]);
    expect(page.meta).toEqual({ hasMore: true });

    warn.mockRestore();
  });

  it('still throws on a malformed envelope — that is a real bug, not a skew row', () => {
    expect(() =>
      parseNotificationsPage({ data: 'not-an-array', meta: { hasMore: false } }),
    ).toThrow();
    expect(() => parseNotificationsPage({ data: [] })).toThrow();
  });
});
