import { HttpErrorResponse } from '@angular/common/http';
import { provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { MeTeacherApplication } from '@knowhub/contracts';
import { of, throwError, type Observable } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { TeacherApplicationApiService } from '../api/teacher-application-api.service';
import { AuthSessionService } from './auth-session.service';
import { TeacherStatusService } from './teacher-status.service';

function apiError(status: number, code: string): Observable<never> {
  return throwError(() => new HttpErrorResponse({ status, error: { error: { code } } }));
}

function meApplication(overrides: Partial<MeTeacherApplication> = {}): MeTeacherApplication {
  return {
    id: '0192b2e0-0000-7000-8000-000000000f01',
    status: 'pending',
    reason: null,
    createdAt: '2026-08-20T00:00:00.000Z',
    reviewedAt: null,
    ...overrides,
  };
}

const SIGNED_IN = {
  user: { id: 'u1', email: 'teacher@example.com', name: 'Teacher', emailVerified: true },
};

/** Flushes the constructor `effect()`'s (microtask-scheduled) run — same house pattern as
 * `NotificationBellComponent`'s spec. */
async function flushEffect(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

function setup(getMine: ReturnType<typeof vi.fn>, sessionValue: unknown = null) {
  const sessionSignal = signal(sessionValue);
  TestBed.configureTestingModule({
    providers: [
      provideZonelessChangeDetection(),
      { provide: TeacherApplicationApiService, useValue: { getMine } },
      { provide: AuthSessionService, useValue: { session: sessionSignal } },
    ],
  });
  const service = TestBed.inject(TeacherStatusService);
  return { service, sessionSignal };
}

afterEach(() => {
  TestBed.resetTestingModule();
});

describe('TeacherStatusService', () => {
  it('does not fetch while signed out, and reads as not verified', async () => {
    const getMine = vi.fn(() => of(meApplication({ status: 'verified' })));
    const { service } = setup(getMine, null);
    await flushEffect();

    expect(getMine).not.toHaveBeenCalled();
    expect(service.status()).toBeNull();
    expect(service.verified()).toBe(false);
  });

  it('fetches once signed in and reports verified on a verified application', async () => {
    const getMine = vi.fn(() => of(meApplication({ status: 'verified' })));
    const { service } = setup(getMine, SIGNED_IN);
    await flushEffect();

    expect(getMine).toHaveBeenCalled();
    expect(service.status()).toBe('verified');
    expect(service.verified()).toBe(true);
  });

  it('reports not verified for a pending application', async () => {
    const getMine = vi.fn(() => of(meApplication({ status: 'pending' })));
    const { service } = setup(getMine, SIGNED_IN);
    await flushEffect();

    expect(service.status()).toBe('pending');
    expect(service.verified()).toBe(false);
  });

  it('treats a 404 NOT_FOUND (never applied) as "none", not an error', async () => {
    const getMine = vi.fn(() => apiError(404, 'NOT_FOUND'));
    const { service } = setup(getMine, SIGNED_IN);
    await flushEffect();

    expect(service.status()).toBe('none');
    expect(service.verified()).toBe(false);
  });

  it('falls back to not-verified (null status), not a crash, on a real fetch error', async () => {
    const getMine = vi.fn(() => apiError(500, 'INTERNAL_ERROR'));
    const { service } = setup(getMine, SIGNED_IN);
    await flushEffect();

    expect(service.status()).toBeNull();
    expect(service.verified()).toBe(false);
  });

  it('resets status to null and stops answering verified once the session clears', async () => {
    const getMine = vi.fn(() => of(meApplication({ status: 'verified' })));
    const { service, sessionSignal } = setup(getMine, SIGNED_IN);
    await flushEffect();
    expect(service.verified()).toBe(true);

    sessionSignal.set(null);
    await flushEffect();

    expect(service.status()).toBeNull();
    expect(service.verified()).toBe(false);
  });
});
