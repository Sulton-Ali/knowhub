import { ApplicationInitStatus, provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { AuthSessionService } from '../../auth/auth-session.service';
import { provideKnowhubI18n } from '../../i18n/provide-knowhub-i18n';
import { NotificationBellComponent } from './notification-bell.component';
import { UnreadNotificationsService } from './unread-notifications.service';

async function setup(options: { signedIn: boolean; count?: number | null }) {
  const sessionValue = options.signedIn
    ? { user: { id: 'u1', email: 'teacher@example.com', name: 'Teacher', emailVerified: true } }
    : null;
  const countSignal = signal<number | null>(options.count ?? null);
  const refresh = vi.fn();

  await TestBed.configureTestingModule({
    imports: [NotificationBellComponent],
    providers: [
      provideZonelessChangeDetection(),
      provideRouter([]),
      ...provideKnowhubI18n(),
      { provide: AuthSessionService, useValue: { session: () => sessionValue } },
      {
        provide: UnreadNotificationsService,
        useValue: { count: countSignal, refresh, decrement: vi.fn() },
      },
    ],
  }).compileComponents();
  await TestBed.inject(ApplicationInitStatus).donePromise;
  const fixture = TestBed.createComponent(NotificationBellComponent);
  fixture.detectChanges();
  // Flushes the constructor `effect()`'s first (microtask-scheduled) run before assertions.
  await new Promise((resolve) => setTimeout(resolve, 0));
  fixture.detectChanges();
  return { fixture, host: fixture.nativeElement as HTMLElement, refresh, countSignal };
}

afterEach(() => {
  TestBed.resetTestingModule();
});

describe('NotificationBellComponent', () => {
  it('renders nothing when signed out, and never refreshes the shared count', async () => {
    const { host, refresh } = await setup({ signedIn: false });

    expect(host.querySelector('[data-testid="notification-bell"]')).toBeNull();
    expect(refresh).not.toHaveBeenCalled();
  });

  it('refreshes the shared unread count once signed in', async () => {
    const { refresh } = await setup({ signedIn: true });

    expect(refresh).toHaveBeenCalled();
  });

  it('shows no badge when there are no unread notifications', async () => {
    const { host } = await setup({ signedIn: true, count: 0 });

    expect(host.querySelector('[data-testid="notification-bell"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="notification-bell-count"]')).toBeNull();
  });

  it('shows the exact unread count under the fetch limit', async () => {
    const { host } = await setup({ signedIn: true, count: 3 });

    expect(host.querySelector('[data-testid="notification-bell-count"]')?.textContent?.trim()).toBe(
      '3',
    );
  });

  it('shows "9+" instead of a fabricated exact count at the fetch cap', async () => {
    const { host } = await setup({ signedIn: true, count: 10 });

    expect(host.querySelector('[data-testid="notification-bell-count"]')?.textContent?.trim()).toBe(
      '9+',
    );
  });

  it('reflects a live update to the shared count without a fresh fetch', async () => {
    const { fixture, host, countSignal } = await setup({ signedIn: true, count: 3 });

    countSignal.set(2);
    fixture.detectChanges();

    expect(host.querySelector('[data-testid="notification-bell-count"]')?.textContent?.trim()).toBe(
      '2',
    );
  });
});
