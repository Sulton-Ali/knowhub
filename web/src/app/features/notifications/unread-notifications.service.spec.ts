import { TestBed } from '@angular/core/testing';
import type { MeNotificationsResponse } from '@knowhub/contracts';
import { of, throwError } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { NotificationsApiService } from '../../api/notifications-api.service';
import { UnreadNotificationsService } from './unread-notifications.service';

function page(count: number): MeNotificationsResponse {
  return {
    data: Array.from({ length: count }, (_, i) => ({
      id: `0192b2e0-0000-7000-8000-00000000a1${i}`,
      type: 'content.approved' as const,
      readAt: null,
      createdAt: '2026-08-20T10:00:00.000Z',
      payload: { targetType: 'content' as const, targetId: '0192b2e0-0000-7000-8000-000000000b02' },
    })),
    meta: { hasMore: false },
  };
}

function setup(list: ReturnType<typeof vi.fn>) {
  TestBed.configureTestingModule({
    providers: [{ provide: NotificationsApiService, useValue: { list } }],
  });
  return TestBed.inject(UnreadNotificationsService);
}

afterEach(() => {
  TestBed.resetTestingModule();
});

describe('UnreadNotificationsService', () => {
  it('refresh() queries unreadOnly and sets count from the row count', () => {
    const list = vi.fn(() => of(page(3)));
    const service = setup(list);

    service.refresh();

    expect(list).toHaveBeenCalledWith({ unreadOnly: true, limit: 10 });
    expect(service.count()).toBe(3);
  });

  it('refresh() sets count to null, not a stale value, when the request fails', () => {
    const list = vi.fn(() => throwError(() => new Error('network down')));
    const service = setup(list);

    service.refresh();

    expect(service.count()).toBeNull();
  });

  it('decrement() lowers the count by one and floors at zero', () => {
    const service = setup(vi.fn(() => of(page(0))));
    service.refresh();
    expect(service.count()).toBe(0);

    service.decrement();
    expect(service.count()).toBe(0);
  });

  it('decrement() is a no-op while the count is still unknown', () => {
    const service = setup(vi.fn(() => of(page(0))));

    service.decrement();

    expect(service.count()).toBeNull();
  });

  it('decrement() steps down from a known count', () => {
    const list = vi.fn(() => of(page(3)));
    const service = setup(list);
    service.refresh();
    expect(service.count()).toBe(3);

    service.decrement();
    expect(service.count()).toBe(2);
  });
});
