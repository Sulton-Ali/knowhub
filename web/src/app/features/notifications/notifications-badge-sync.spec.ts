import { ApplicationInitStatus, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { MeNotificationsResponse, Notification } from '@knowhub/contracts';
import { of } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { NotificationsApiService } from '../../api/notifications-api.service';
import { AuthSessionService } from '../../auth/auth-session.service';
import { provideKnowhubI18n } from '../../i18n/provide-knowhub-i18n';
import { NotificationBellComponent } from './notification-bell.component';
import { NotificationsListComponent } from './notifications-list.component';

const NOTIFICATION: Notification = {
  id: '0192b2e0-0000-7000-8000-000000000f01',
  type: 'content.approved',
  readAt: null,
  createdAt: '2026-08-20T10:00:00.000Z',
  payload: { targetType: 'content', targetId: '0192b2e0-0000-7000-8000-000000000f02' },
};

/**
 * The bell and `/notifications` are built as separate components on purpose — but both
 * must read/write the SAME `UnreadNotificationsService` instance (`providedIn: 'root'`),
 * or the badge goes stale until reload (review finding, phase-7/t15). This spec proves
 * that end to end through the real service, not a stub of it: only `NotificationsApiService`
 * is stubbed here.
 */
async function setup() {
  // Both the bell's `unreadOnly` fetch and the list's plain fetch return the same single
  // row here — the point of this spec is the shared decrement, not the query shape.
  const list = vi.fn(() =>
    of({ data: [NOTIFICATION], meta: { hasMore: false } } satisfies MeNotificationsResponse),
  );
  const markRead = vi.fn(() => of({ ...NOTIFICATION, readAt: '2026-08-21T00:00:00.000Z' }));

  await TestBed.configureTestingModule({
    imports: [NotificationBellComponent, NotificationsListComponent],
    providers: [
      provideZonelessChangeDetection(),
      provideRouter([]),
      ...provideKnowhubI18n(),
      {
        provide: AuthSessionService,
        useValue: {
          session: () => ({
            user: { id: 'u1', email: 'teacher@example.com', name: 'Teacher', emailVerified: true },
          }),
        },
      },
      { provide: NotificationsApiService, useValue: { list, markRead } },
    ],
  }).compileComponents();
  await TestBed.inject(ApplicationInitStatus).donePromise;

  const bellFixture = TestBed.createComponent(NotificationBellComponent);
  bellFixture.detectChanges();
  await new Promise((resolve) => setTimeout(resolve, 0));
  bellFixture.detectChanges();

  const listFixture = TestBed.createComponent(NotificationsListComponent);
  listFixture.detectChanges();
  await vi.waitFor(() => expect(listFixture.componentInstance.loading()).toBe(false));
  listFixture.detectChanges();

  return { bellFixture, listFixture, markRead };
}

afterEach(() => {
  TestBed.resetTestingModule();
});

describe('unread badge sync between the list and the bell', () => {
  it('decrements the shared count when marking a row read, and the bell reflects it without a refetch', async () => {
    const { bellFixture, listFixture, markRead } = await setup();
    const bellHost = bellFixture.nativeElement as HTMLElement;
    const listHost = listFixture.nativeElement as HTMLElement;

    expect(
      bellHost.querySelector('[data-testid="notification-bell-count"]')?.textContent?.trim(),
    ).toBe('1');

    const markReadButton = listHost.querySelector<HTMLButtonElement>(
      '[data-testid="notification-mark-read"]',
    );
    markReadButton?.click();
    await vi.waitFor(() => expect(markRead).toHaveBeenCalledWith(NOTIFICATION.id));
    await vi.waitFor(() =>
      expect(listFixture.componentInstance.notifications()[0]?.readAt).not.toBeNull(),
    );

    bellFixture.detectChanges();
    expect(bellHost.querySelector('[data-testid="notification-bell-count"]')).toBeNull();
  });
});
