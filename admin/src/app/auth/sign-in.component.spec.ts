import { ApplicationInitStatus, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { describe, expect, it, vi } from 'vitest';

import { provideKnowhubI18n } from '../i18n/provide-knowhub-i18n';
import { AuthSessionService } from './auth-session.service';
import { SignInComponent } from './sign-in.component';

async function setup(options: { returnUrl?: string; signInEmail?: ReturnType<typeof vi.fn> }) {
  const signInEmail = options.signInEmail ?? vi.fn(async () => undefined);
  const navigateByUrl = vi.fn(async () => true);
  await TestBed.configureTestingModule({
    imports: [SignInComponent],
    providers: [
      provideZonelessChangeDetection(),
      ...provideKnowhubI18n(),
      { provide: AuthSessionService, useValue: { signInEmail } },
      { provide: Router, useValue: { navigateByUrl } },
      {
        provide: ActivatedRoute,
        useValue: {
          snapshot: {
            queryParamMap: convertToParamMap(
              options.returnUrl !== undefined ? { returnUrl: options.returnUrl } : {},
            ),
          },
        },
      },
    ],
  }).compileComponents();
  await TestBed.inject(ApplicationInitStatus).donePromise;
  const fixture = TestBed.createComponent(SignInComponent);
  fixture.detectChanges();
  const component = fixture.componentInstance;
  component.form.setValue({ email: 'mod@example.com', password: 'correct-horse' });
  return { fixture, component, signInEmail, navigateByUrl };
}

describe('SignInComponent', () => {
  it('navigates to a safe returnUrl after a successful sign-in', async () => {
    const { component, navigateByUrl } = await setup({ returnUrl: '/moderation' });

    await component.submit();

    expect(navigateByUrl).toHaveBeenCalledWith('/moderation');
  });

  it('falls back to / when there is no returnUrl', async () => {
    const { component, navigateByUrl } = await setup({});

    await component.submit();

    expect(navigateByUrl).toHaveBeenCalledWith('/');
  });

  it('falls back to / for a protocol-relative returnUrl', async () => {
    const { component, navigateByUrl } = await setup({ returnUrl: '//evil.com' });

    await component.submit();

    expect(navigateByUrl).toHaveBeenCalledWith('/');
  });

  it('falls back to / for an absolute-URL returnUrl', async () => {
    const { component, navigateByUrl } = await setup({ returnUrl: 'https://evil.com' });

    await component.submit();

    expect(navigateByUrl).toHaveBeenCalledWith('/');
  });

  it('falls back to / for a javascript: returnUrl', async () => {
    const { component, navigateByUrl } = await setup({ returnUrl: 'javascript:alert(1)' });

    await component.submit();

    expect(navigateByUrl).toHaveBeenCalledWith('/');
  });

  it('falls back to / for a backslash-disguised returnUrl', async () => {
    const { component, navigateByUrl } = await setup({ returnUrl: '/\\evil' });

    await component.submit();

    expect(navigateByUrl).toHaveBeenCalledWith('/');
  });

  // The URL Standard strips ASCII tab/CR/LF before parsing, so `/\t/evil.com` resolves
  // to `//evil.com` in a real browser — a cross-origin jump — even though it starts with
  // a single `/`. See `return-url.spec.ts` for the `new URL(...)` proof.
  it('falls back to / for a tab-obscured returnUrl', async () => {
    const { component, navigateByUrl } = await setup({ returnUrl: '/\t/evil.com' });

    await component.submit();

    expect(navigateByUrl).toHaveBeenCalledWith('/');
  });

  it('falls back to / for a carriage-return-obscured returnUrl', async () => {
    const { component, navigateByUrl } = await setup({ returnUrl: '/\r/evil.com' });

    await component.submit();

    expect(navigateByUrl).toHaveBeenCalledWith('/');
  });

  it('falls back to / for a newline-obscured returnUrl', async () => {
    const { component, navigateByUrl } = await setup({ returnUrl: '/\n/evil.com' });

    await component.submit();

    expect(navigateByUrl).toHaveBeenCalledWith('/');
  });

  // Not rejected — these stay same-origin in a real browser (proved in
  // `return-url.spec.ts`), so the component passes them through unchanged.
  it('navigates to a percent-encoded-slash returnUrl unchanged (stays same-origin)', async () => {
    const { component, navigateByUrl } = await setup({ returnUrl: '/%2F%2Fevil.com' });

    await component.submit();

    expect(navigateByUrl).toHaveBeenCalledWith('/%2F%2Fevil.com');
  });

  it('navigates to a dot-segment returnUrl unchanged (stays same-origin)', async () => {
    const { component, navigateByUrl } = await setup({ returnUrl: '/..//evil.com' });

    await component.submit();

    expect(navigateByUrl).toHaveBeenCalledWith('/..//evil.com');
  });

  it('navigates to a returnUrl carrying a nested returnUrl param unchanged (harmless text)', async () => {
    const { component, navigateByUrl } = await setup({
      returnUrl: '/foo?returnUrl=https://evil.com',
    });

    await component.submit();

    expect(navigateByUrl).toHaveBeenCalledWith('/foo?returnUrl=https://evil.com');
  });

  it('never navigates when sign-in fails', async () => {
    const signInEmail = vi.fn(async () => {
      throw new Error('boom');
    });
    const { component, navigateByUrl } = await setup({ returnUrl: '/moderation', signInEmail });

    await component.submit();

    expect(navigateByUrl).not.toHaveBeenCalled();
    expect(component.errorKey()).not.toBeNull();
  });
});
