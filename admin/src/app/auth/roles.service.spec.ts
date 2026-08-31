import { HttpErrorResponse } from '@angular/common/http';
import { provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { MeRolesResponse } from '@knowhub/contracts';
import { of, throwError, type Observable } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { RolesApiService } from './roles-api.service';
import { AuthSessionService } from './auth-session.service';
import { RolesService } from './roles.service';

function apiError(status: number, code: string): Observable<never> {
  return throwError(() => new HttpErrorResponse({ status, error: { error: { code } } }));
}

const SIGNED_IN = {
  user: { id: 'u1', email: 'mod@example.com', name: 'Moderator', emailVerified: true },
};

/** Flushes the constructor `effect()`'s (microtask-scheduled) run — same house pattern as
 * `TeacherStatusService`'s spec (`web/src/app/auth/teacher-status.service.spec.ts`). */
async function flushEffect(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

function setup(getMine: ReturnType<typeof vi.fn>, sessionValue: unknown = null) {
  const sessionSignal = signal(sessionValue);
  TestBed.configureTestingModule({
    providers: [
      provideZonelessChangeDetection(),
      { provide: RolesApiService, useValue: { getMine } },
      { provide: AuthSessionService, useValue: { session: sessionSignal } },
    ],
  });
  const service = TestBed.inject(RolesService);
  return { service, sessionSignal };
}

afterEach(() => {
  TestBed.resetTestingModule();
});

describe('RolesService', () => {
  it('does not fetch while signed out, and reads as not super_admin', async () => {
    const getMine = vi.fn((): Observable<MeRolesResponse> => of({ roles: ['super_admin'] }));
    const { service } = setup(getMine, null);
    await flushEffect();

    expect(getMine).not.toHaveBeenCalled();
    expect(service.roles()).toBeNull();
    expect(service.isSuperAdmin()).toBe(false);
  });

  it('fetches once signed in and reports super_admin when present', async () => {
    const getMine = vi.fn((): Observable<MeRolesResponse> =>
      of({ roles: ['moderator', 'super_admin'] }),
    );
    const { service } = setup(getMine, SIGNED_IN);
    await flushEffect();

    expect(getMine).toHaveBeenCalled();
    expect(service.roles()).toEqual(['moderator', 'super_admin']);
    expect(service.isSuperAdmin()).toBe(true);
  });

  it('reports not super_admin for a moderator-only caller', async () => {
    const getMine = vi.fn((): Observable<MeRolesResponse> => of({ roles: ['moderator'] }));
    const { service } = setup(getMine, SIGNED_IN);
    await flushEffect();

    expect(service.roles()).toEqual(['moderator']);
    expect(service.isSuperAdmin()).toBe(false);
  });

  it('falls back to the moderator baseline (null roles, not super_admin) on a fetch error', async () => {
    const getMine = vi.fn((): Observable<MeRolesResponse> => apiError(500, 'INTERNAL_ERROR'));
    const { service } = setup(getMine, SIGNED_IN);
    await flushEffect();

    expect(service.roles()).toBeNull();
    expect(service.isSuperAdmin()).toBe(false);
  });

  it('resets roles to null and stops answering super_admin once the session clears', async () => {
    const getMine = vi.fn((): Observable<MeRolesResponse> => of({ roles: ['super_admin'] }));
    const { service, sessionSignal } = setup(getMine, SIGNED_IN);
    await flushEffect();
    expect(service.isSuperAdmin()).toBe(true);

    sessionSignal.set(null);
    await flushEffect();

    expect(service.roles()).toBeNull();
    expect(service.isSuperAdmin()).toBe(false);
  });
});
