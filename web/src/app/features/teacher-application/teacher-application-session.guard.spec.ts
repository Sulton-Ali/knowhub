import { provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router, UrlTree } from '@angular/router';
import { describe, expect, it } from 'vitest';

import { AuthSessionService, type AuthSessionState } from '../../auth/auth-session.service';
import { teacherApplicationSessionGuard } from './teacher-application-session.guard';

function setup(session: AuthSessionState | null) {
  TestBed.configureTestingModule({
    providers: [
      provideZonelessChangeDetection(),
      provideRouter([]),
      { provide: AuthSessionService, useValue: { session: signal(session) } },
    ],
  });
  return {
    router: TestBed.inject(Router),
  };
}

describe('teacherApplicationSessionGuard', () => {
  it('allows navigation when a session is hydrated', () => {
    const { router } = setup({
      user: { id: 'u1', email: 'a@example.com', name: 'Aziza', emailVerified: true },
    });

    const result = TestBed.runInInjectionContext(() =>
      teacherApplicationSessionGuard({} as never, { url: '/apply-to-teach' } as never),
    );

    expect(result).toBe(true);
    void router;
  });

  it('redirects to sign-in with a returnUrl when there is no session', () => {
    setup(null);

    const result = TestBed.runInInjectionContext(() =>
      teacherApplicationSessionGuard({} as never, { url: '/apply-to-teach' } as never),
    );

    expect(result).toBeInstanceOf(UrlTree);
    expect((result as UrlTree).toString()).toBe('/auth/sign-in?returnUrl=%2Fapply-to-teach');
  });
});
