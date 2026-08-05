import { ApplicationInitStatus, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it, vi } from 'vitest';

import { provideKnowhubI18n } from '../i18n/provide-knowhub-i18n';
import { AuthSessionService } from './auth-session.service';
import { KNOWHUB_API_BASE_URL } from './knowhub-api-url';

describe('AuthSessionService', () => {
  it('hydrates session from getSession', async () => {
    const getSession = vi.fn(async () => ({
      data: {
        user: {
          id: 'user-1',
          email: 'test@example.com',
          name: 'Test User',
          emailVerified: true,
        },
      },
    }));

    await TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        ...provideKnowhubI18n(),
        { provide: KNOWHUB_API_BASE_URL, useValue: 'http://localhost:3000' },
        AuthSessionService,
      ],
    }).compileComponents();

    await TestBed.inject(ApplicationInitStatus).donePromise;

    const service = TestBed.inject(AuthSessionService);
    (service as unknown as { client: { getSession: typeof getSession } }).client = {
      getSession,
    } as never;

    await service.hydrateSession();

    expect(getSession).toHaveBeenCalled();
    expect(service.session()?.user.email).toBe('test@example.com');
  });

  it('signInEmail throws when the client returns an error', async () => {
    const signInEmail = vi.fn(async () => ({
      data: null,
      error: { body: { error: { code: 'INVALID_EMAIL_OR_PASSWORD' } } },
    }));
    const getSession = vi.fn(async () => ({ data: { user: null } }));

    await TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        ...provideKnowhubI18n(),
        { provide: KNOWHUB_API_BASE_URL, useValue: 'http://localhost:3000' },
        AuthSessionService,
      ],
    }).compileComponents();

    await TestBed.inject(ApplicationInitStatus).donePromise;

    const service = TestBed.inject(AuthSessionService);
    (
      service as unknown as {
        client: { signIn: { email: typeof signInEmail }; getSession: typeof getSession };
      }
    ).client = {
      signIn: { email: signInEmail },
      getSession,
    } as never;

    await expect(
      service.signInEmail({ email: 'test@example.com', password: 'wrong' }),
    ).rejects.toMatchObject({
      body: { error: { code: 'INVALID_EMAIL_OR_PASSWORD' } },
    });
    expect(getSession).not.toHaveBeenCalled();
  });
});
