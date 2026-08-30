import { ApplicationInitStatus, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { MeNotificationsResponse } from '@knowhub/contracts';
import { of } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { AuthSessionService } from '../../auth/auth-session.service';
import { NotificationsApiService } from '../../api/notifications-api.service';
import { provideKnowhubI18n } from '../../i18n/provide-knowhub-i18n';
import { NotificationBellComponent } from './notification-bell.component';

function page(count: number, hasMore = false): MeNotificationsResponse {
  return {
    data: Array.from({ length: count }, (_, i) => ({
      id: `0192b2e0-0000-7000-8000-00000000a0${i}`,
      type: 'content.approved' as const,
      readAt: null,
      createdAt: '2026-08-20T10:00:00.000Z',
      payload: { targetType: 'content' as const, targetId: '0192b2e0-0000-7000-8000-000000000b01' },
    })),
    meta: { hasMore },
  };
}

async function setup(options: { signedIn: boolean; list?: ReturnType<typeof vi.fn> }) {
  const list = options.list ?? vi.fn(() => of(page(0)));
  const sessionValue = options.signedIn
    ? { user: { id: 'u1', email: 'teacher@example.com', name: 'Teacher', emailVerified: true } }
    : null;

  await TestBed.configureTestingModule({
    imports: [NotificationBellComponent],
    providers: [
      provideZonelessChangeDetection(),
      provideRouter([]),
      ...provideKnowhubI18n(),
      { provide: AuthSessionService, useValue: { session: () => sessionValue } },
      { provide: NotificationsApiService, useValue: { list } },
    ],
  }).compileComponents();
  await TestBed.inject(ApplicationInitStatus).donePromise;
  const fixture = TestBed.createComponent(NotificationBellComponent);
  fixture.detectChanges();
  // Flushes the constructor `effect()`'s first (microtask-scheduled) run before assertions.
  await new Promise((resolve) => setTimeout(resolve, 0));
  fixture.detectChanges();
  return { fixture, host: fixture.nativeElement as HTMLElement, list };
}

afterEach(() => {
  TestBed.resetTestingModule();
});

describe('NotificationBellComponent', () => {
  it('renders nothing when signed out, and never calls the API', async () => {
    const list = vi.fn(() => of(page(0)));
    const { host, list: called } = await setup({ signedIn: false, list });

    expect(host.querySelector('[data-testid="notification-bell"]')).toBeNull();
    expect(called).not.toHaveBeenCalled();
  });

  it('shows no badge when there are no unread notifications', async () => {
    const { fixture, host } = await setup({ signedIn: true, list: vi.fn(() => of(page(0))) });
    await vi.waitFor(() => expect(fixture.componentInstance.unreadCount()).toBe(0));
    fixture.detectChanges();

    expect(host.querySelector('[data-testid="notification-bell"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="notification-bell-count"]')).toBeNull();
  });

  it('shows the exact unread count under the fetch limit', async () => {
    const { fixture, host } = await setup({ signedIn: true, list: vi.fn(() => of(page(3))) });
    await vi.waitFor(() => expect(fixture.componentInstance.unreadCount()).toBe(3));
    fixture.detectChanges();

    expect(host.querySelector('[data-testid="notification-bell-count"]')?.textContent?.trim()).toBe(
      '3',
    );
  });

  it('shows "9+" instead of a fabricated exact count at the fetch cap', async () => {
    const { fixture, host } = await setup({
      signedIn: true,
      list: vi.fn(() => of(page(10, true))),
    });
    await vi.waitFor(() => expect(fixture.componentInstance.unreadCount()).toBe(10));
    fixture.detectChanges();

    expect(host.querySelector('[data-testid="notification-bell-count"]')?.textContent?.trim()).toBe(
      '9+',
    );
  });

  it('queries unreadOnly so the badge counts only what needs attention', async () => {
    const list = vi.fn(() => of(page(1)));
    const { fixture } = await setup({ signedIn: true, list });
    await vi.waitFor(() => expect(fixture.componentInstance.unreadCount()).toBe(1));

    expect(list).toHaveBeenCalledWith({ unreadOnly: true, limit: 10 });
  });
});
