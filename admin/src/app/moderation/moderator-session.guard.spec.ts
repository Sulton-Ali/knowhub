import { provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router, UrlTree } from '@angular/router';
import { describe, expect, it } from 'vitest';

import { AuthSessionService, type AuthSessionState } from '../auth/auth-session.service';
import { moderatorSessionGuard } from './moderator-session.guard';

function setup(session: AuthSessionState | null) {
  TestBed.configureTestingModule({
    providers: [
      provideZonelessChangeDetection(),
      provideRouter([]),
      { provide: AuthSessionService, useValue: { session: signal(session) } },
    ],
  });
  return { router: TestBed.inject(Router) };
}

describe('moderatorSessionGuard', () => {
  it('allows navigation when a session is hydrated', () => {
    const { router } = setup({
      user: { id: 'u1', email: 'mod@example.com', name: 'Moderator', emailVerified: true },
    });

    const result = TestBed.runInInjectionContext(() =>
      moderatorSessionGuard({} as never, { url: '/moderation' } as never),
    );

    expect(result).toBe(true);
    void router;
  });

  it('redirects to sign-in when there is no session', () => {
    setup(null);

    const result = TestBed.runInInjectionContext(() =>
      moderatorSessionGuard({} as never, { url: '/moderation' } as never),
    );

    expect(result).toBeInstanceOf(UrlTree);
    expect((result as UrlTree).toString()).toBe('/auth/sign-in?returnUrl=%2Fmoderation');
  });
});
