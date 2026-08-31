import { HttpErrorResponse } from '@angular/common/http';
import { ApplicationInitStatus, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { MeNotificationsResponse, Notification } from '@knowhub/contracts';
import { translations } from '@knowhub/i18n';
import { of, throwError, type Observable } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { NotificationsApiService } from '../../api/notifications-api.service';
import { provideKnowhubI18n } from '../../i18n/provide-knowhub-i18n';
import { NotificationsListComponent } from './notifications-list.component';
import { UnreadNotificationsService } from './unread-notifications.service';

const t = translations.uz;

function contentNotification(overrides: Partial<Notification> = {}): Notification {
  return {
    id: '0192b2e0-0000-7000-8000-000000000c01',
    type: 'content.rejected',
    readAt: null,
    createdAt: '2026-08-20T10:00:00.000Z',
    payload: { targetType: 'content', targetId: '0192b2e0-0000-7000-8000-000000000c02' },
    ...overrides,
  } as Notification;
}

function applicationNotification(overrides: Partial<Notification> = {}): Notification {
  return {
    id: '0192b2e0-0000-7000-8000-000000000c03',
    type: 'application.approved',
    readAt: '2026-08-19T10:00:00.000Z',
    createdAt: '2026-08-18T10:00:00.000Z',
    payload: { applicationId: '0192b2e0-0000-7000-8000-000000000c04' },
    ...overrides,
  } as Notification;
}

function apiError(status: number, code: string): Observable<never> {
  return throwError(() => new HttpErrorResponse({ status, error: { error: { code } } }));
}

async function setup(list: ReturnType<typeof vi.fn>, markRead?: ReturnType<typeof vi.fn>) {
  const decrement = vi.fn();
  await TestBed.configureTestingModule({
    imports: [NotificationsListComponent],
    providers: [
      provideZonelessChangeDetection(),
      ...provideKnowhubI18n(),
      { provide: NotificationsApiService, useValue: { list, markRead: markRead ?? vi.fn() } },
      {
        provide: UnreadNotificationsService,
        useValue: { count: () => null, refresh: vi.fn(), decrement },
      },
    ],
  }).compileComponents();
  await TestBed.inject(ApplicationInitStatus).donePromise;
  const fixture = TestBed.createComponent(NotificationsListComponent);
  fixture.detectChanges();
  const c = fixture.componentInstance;
  await vi.waitFor(() => expect(c.loading()).toBe(false));
  fixture.detectChanges();
  return { fixture, component: c, host: fixture.nativeElement as HTMLElement, decrement };
}

afterEach(() => {
  TestBed.resetTestingModule();
});

describe('NotificationsListComponent — empty and error states', () => {
  it('shows an empty state, not a blank list, with zero notifications', async () => {
    const list = vi.fn(() =>
      of({ data: [], meta: { hasMore: false } } satisfies MeNotificationsResponse),
    );
    const { host } = await setup(list);

    const empty = host.querySelector('[data-testid="notifications-empty"]');
    expect(empty).not.toBeNull();
    expect(empty?.querySelector('svg')).not.toBeNull();
    expect(empty?.textContent).toContain(t.notifications.empty);
    expect(empty?.textContent).toContain(t.notifications.emptyHint);
  });

  it('shows a translated error, never the raw code, when the list request fails', async () => {
    const list = vi.fn(() => apiError(500, 'INTERNAL_ERROR'));
    const { host } = await setup(list);

    expect(host.textContent).toContain(t.errors.INTERNAL_ERROR);
    expect(host.textContent).not.toContain('INTERNAL_ERROR');
  });
});

describe('NotificationsListComponent — composed messages', () => {
  it('composes a content.* message from the payload targetType, not a server sentence', async () => {
    const list = vi.fn(() =>
      of({
        data: [contentNotification()],
        meta: { hasMore: false },
      } satisfies MeNotificationsResponse),
    );
    const { host } = await setup(list);

    const message = host.querySelector('[data-testid="notification-message"]')?.textContent?.trim();
    expect(message).toBe(
      t.notifications.message.content.rejected.replace(
        '{{targetType}}',
        t.notifications.targetType.content,
      ),
    );
  });

  it('composes an application.* message with no targetType interpolation', async () => {
    const list = vi.fn(() =>
      of({
        data: [applicationNotification()],
        meta: { hasMore: false },
      } satisfies MeNotificationsResponse),
    );
    const { host } = await setup(list);

    expect(host.querySelector('[data-testid="notification-message"]')?.textContent?.trim()).toBe(
      t.notifications.message.application.approved,
    );
  });
});

describe('NotificationsListComponent — read state and mark-read', () => {
  it('shows a mark-read button only for an unread row', async () => {
    const list = vi.fn(() =>
      of({
        data: [
          contentNotification({ readAt: null }),
          applicationNotification({ readAt: '2026-08-19T00:00:00.000Z' }),
        ],
        meta: { hasMore: false },
      } satisfies MeNotificationsResponse),
    );
    const { host } = await setup(list);

    const buttons = host.querySelectorAll('[data-testid="notification-mark-read"]');
    expect(buttons.length).toBe(1);
  });

  it('calls POST /me/notifications/{id}/read and flips the row to read on click', async () => {
    const unread = contentNotification({ readAt: null });
    const list = vi.fn(() =>
      of({ data: [unread], meta: { hasMore: false } } satisfies MeNotificationsResponse),
    );
    const markRead = vi.fn(() =>
      of({ ...unread, readAt: '2026-08-21T00:00:00.000Z' } as Notification),
    );
    const { fixture, host, decrement } = await setup(list, markRead);

    const button = host.querySelector<HTMLButtonElement>('[data-testid="notification-mark-read"]');
    button?.click();
    await vi.waitFor(() => expect(markRead).toHaveBeenCalledWith(unread.id));
    await vi.waitFor(() =>
      expect(fixture.componentInstance.notifications()[0]?.readAt).not.toBeNull(),
    );
    fixture.detectChanges();

    expect(host.querySelector('[data-testid="notification-mark-read"]')).toBeNull();
    // The shared badge (`UnreadNotificationsService`) is corrected in place, not left
    // stale until the next reload — see `notifications-badge-sync.spec.ts` for the
    // cross-component proof through the real service.
    expect(decrement).toHaveBeenCalledTimes(1);
  });

  it('does not decrement the shared badge when marking read fails', async () => {
    const unread = contentNotification({ readAt: null });
    const list = vi.fn(() =>
      of({ data: [unread], meta: { hasMore: false } } satisfies MeNotificationsResponse),
    );
    const markRead = vi.fn(() => apiError(409, 'CONFLICT'));
    const { fixture, host, decrement } = await setup(list, markRead);

    const button = host.querySelector<HTMLButtonElement>('[data-testid="notification-mark-read"]');
    button?.click();
    await vi.waitFor(() => expect(markRead).toHaveBeenCalledWith(unread.id));
    await vi.waitFor(() =>
      expect(fixture.componentInstance.markReadState(unread.id).errorCode).toBe('CONFLICT'),
    );

    expect(decrement).not.toHaveBeenCalled();
  });
});

describe('NotificationsListComponent — load more', () => {
  it('walks a second page on load more, appending rather than replacing', async () => {
    const pageOne: MeNotificationsResponse = {
      data: [contentNotification({ id: '0192b2e0-0000-7000-8000-000000000d01' })],
      meta: { hasMore: true, nextCursor: 'cursor-1' },
    };
    const pageTwo: MeNotificationsResponse = {
      data: [applicationNotification({ id: '0192b2e0-0000-7000-8000-000000000d02' })],
      meta: { hasMore: false },
    };
    const list = vi.fn().mockReturnValueOnce(of(pageOne)).mockReturnValueOnce(of(pageTwo));
    const { fixture, host } = await setup(list);

    expect(host.querySelectorAll('[data-testid="notification-row"]').length).toBe(1);

    const loadMoreButton = host.querySelector<HTMLButtonElement>(
      '[data-testid="notifications-load-more"]',
    );
    loadMoreButton?.click();
    await vi.waitFor(() => expect(fixture.componentInstance.notifications().length).toBe(2));
    fixture.detectChanges();

    expect(list).toHaveBeenLastCalledWith({ cursor: 'cursor-1' });
    expect(host.querySelectorAll('[data-testid="notification-row"]').length).toBe(2);
  });
});
