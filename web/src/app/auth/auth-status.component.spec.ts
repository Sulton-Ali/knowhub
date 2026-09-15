import { ApplicationInitStatus, provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { provideKnowhubI18n } from '../i18n/provide-knowhub-i18n';
import { AuthSessionService } from './auth-session.service';
import { AuthStatusComponent } from './auth-status.component';
import { TeacherStatusService } from './teacher-status.service';

const AUTHOR_LINK_TESTIDS_SELECTOR =
  'a[href="/author/content"], a[href="/author/library"], a[href="/author/paths"]';

async function setup(options: { signedIn: boolean; verified: boolean | null }) {
  const sessionValue = options.signedIn
    ? { user: { id: 'u1', email: 'teacher@example.com', name: 'Teacher', emailVerified: true } }
    : null;
  const verifiedSignal = signal(options.verified === true);

  await TestBed.configureTestingModule({
    imports: [AuthStatusComponent],
    providers: [
      provideZonelessChangeDetection(),
      provideRouter([]),
      ...provideKnowhubI18n(),
      { provide: AuthSessionService, useValue: { session: () => sessionValue, signOut: vi.fn() } },
      { provide: TeacherStatusService, useValue: { verified: verifiedSignal } },
    ],
  }).compileComponents();
  await TestBed.inject(ApplicationInitStatus).donePromise;
  const fixture = TestBed.createComponent(AuthStatusComponent);
  fixture.detectChanges();
  return { fixture, host: fixture.nativeElement as HTMLElement, verifiedSignal };
}

afterEach(() => {
  TestBed.resetTestingModule();
});

describe('AuthStatusComponent — Author nav gating (P7-T24)', () => {
  it('shows no Author links when signed out', async () => {
    const { host } = await setup({ signedIn: false, verified: null });

    expect(host.querySelectorAll(AUTHOR_LINK_TESTIDS_SELECTOR).length).toBe(0);
  });

  it('hides the Author links for a signed-in but unverified session — the P7-T24 bug', async () => {
    const { host } = await setup({ signedIn: true, verified: false });

    expect(host.querySelectorAll(AUTHOR_LINK_TESTIDS_SELECTOR).length).toBe(0);
    // The rest of the signed-in widget still renders.
    expect(host.querySelector('a[href="/profile"]')).not.toBeNull();
  });

  it('hides the Author links while the teacher-status check is still loading (verified() reads false)', async () => {
    const { host } = await setup({ signedIn: true, verified: null });

    expect(host.querySelectorAll(AUTHOR_LINK_TESTIDS_SELECTOR).length).toBe(0);
  });

  it('shows all three Author links once teacher status resolves verified', async () => {
    const { host } = await setup({ signedIn: true, verified: true });

    expect(host.querySelector('a[href="/author/content"]')).not.toBeNull();
    expect(host.querySelector('a[href="/author/library"]')).not.toBeNull();
    expect(host.querySelector('a[href="/author/paths"]')).not.toBeNull();
  });

  it('reflects a live verified() flip without a fresh fetch', async () => {
    const { fixture, host, verifiedSignal } = await setup({ signedIn: true, verified: false });
    expect(host.querySelectorAll(AUTHOR_LINK_TESTIDS_SELECTOR).length).toBe(0);

    verifiedSignal.set(true);
    fixture.detectChanges();

    expect(host.querySelectorAll(AUTHOR_LINK_TESTIDS_SELECTOR).length).toBe(3);
  });
});

describe('AuthStatusComponent — phone-width overflow fix (phase-7.5/F13)', () => {
  it('signed out: keeps both auth links and shrinks their spacing/padding below md', async () => {
    const { host } = await setup({ signedIn: false, verified: null });

    const signIn = host.querySelector('a[href="/auth/sign-in"]');
    const signUp = host.querySelector('a[href="/auth/sign-up"]');
    expect(signIn).not.toBeNull();
    expect(signUp).not.toBeNull();

    // Never lets the sign-in path be hidden — it stays a plain visible text link, never
    // a `hidden` mutation, at any width.
    expect(signIn?.className).toContain('whitespace-nowrap');
    expect(signIn?.className).not.toContain('hidden');

    // A ~28px tap target below md (text-xs line-height ~16px + py-1.5 ~12px), collapsing
    // back to no vertical padding at md+ where the surrounding text is already text-sm.
    expect(signIn?.className).toContain('py-1.5');
    expect(signIn?.className).toContain('md:py-0');

    // The primary CTA never wraps onto a second line and shrinks under md, restoring
    // its original padding at md+.
    expect(signUp?.className).toContain('whitespace-nowrap');
    expect(signUp?.className).toContain('px-1.5');
    expect(signUp?.className).toContain('md:px-3.5');

    const wrap = signIn?.parentElement;
    expect(wrap?.className).toContain('gap-1');
    expect(wrap?.className).toContain('md:gap-3');
  });

  it('signed in: shrinks the sign-out button padding below md, restoring it at md+', async () => {
    const { host } = await setup({ signedIn: true, verified: false });

    const signOut = host.querySelector('button');
    expect(signOut?.className).toContain('px-2');
    expect(signOut?.className).toContain('md:px-3');
  });
});

describe('AuthStatusComponent — avatar chip initials (phase-7.5/D1)', () => {
  it('takes the first letter of up to two name words', async () => {
    const { fixture } = await setup({ signedIn: true, verified: false });

    expect(
      fixture.componentInstance.initials({ name: 'Aziza Karimova', email: 'a@example.com' }),
    ).toBe('AK');
    expect(
      fixture.componentInstance.initials({ name: 'Teacher', email: 'teacher@example.com' }),
    ).toBe('T');
  });

  it('falls back to the email local part when the name is blank', async () => {
    const { fixture } = await setup({ signedIn: true, verified: false });

    expect(
      fixture.componentInstance.initials({ name: '  ', email: 'ab.student@example.com' }),
    ).toBe('AB');
  });
});
