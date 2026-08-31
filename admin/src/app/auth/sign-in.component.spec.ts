import { ApplicationInitStatus, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, DefaultUrlSerializer, Router, convertToParamMap } from '@angular/router';
import { describe, expect, it, vi } from 'vitest';

import { provideKnowhubI18n } from '../i18n/provide-knowhub-i18n';
import { AuthSessionService } from './auth-session.service';
import { SignInComponent } from './sign-in.component';

const KNOWHUB_ORIGIN = 'https://knowhub.app';
const routerUrlSerializer = new DefaultUrlSerializer();

/** Same reasoning as `return-url.spec.ts`: check what the router will actually resolve
 * the navigated-to string to, not the raw string itself. */
function originAfterRouterResolves(candidate: string): string {
  const tree = routerUrlSerializer.parse(candidate);
  const normalized = routerUrlSerializer.serialize(tree);
  return new URL(normalized, KNOWHUB_ORIGIN).origin;
}

async function setup(options: { returnUrl?: string; signInEmail?: ReturnType<typeof vi.fn> }) {
  const signInEmail = options.signInEmail ?? vi.fn(async () => undefined);
  const navigateByUrl = vi.fn<(url: string) => Promise<boolean>>(async () => true);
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

// Every one of these must make the component navigate somewhere that resolves to the
// app's own origin — the `(` auxiliary-outlet-group bypass and its control-character
// variants (see `return-url.ts` and `return-url.spec.ts`), the bare control-character
// shapes, and the classic open-redirect shapes.
const NEVER_LEAVES_THE_APP_ORIGIN = [
  '//evil.com',
  '/\\evil',
  'https://evil.com',
  'javascript:alert(1)',
  '/\t/evil.com',
  '/\r/evil.com',
  '/\n/evil.com',
  '/(//evil.com',
  '/(//evil.com)',
  '/(\t//evil.com',
  '/\t(//evil.com',
  '/(\r//evil.com',
  '/(\n//evil.com',
  // Not actually dangerous once verified against the real sink, but pinned down
  // explicitly end-to-end too.
  '/%2F%2Fevil.com',
  '/..//evil.com',
  '/foo?returnUrl=https://evil.com',
];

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

  it.each(NEVER_LEAVES_THE_APP_ORIGIN)(
    'never navigates the app off its own origin for returnUrl %j',
    async (returnUrl) => {
      const { component, navigateByUrl } = await setup({ returnUrl });

      await component.submit();

      expect(navigateByUrl).toHaveBeenCalledTimes(1);
      const navigatedTo = navigateByUrl.mock.calls[0]![0] as string;
      expect(originAfterRouterResolves(navigatedTo)).toBe(KNOWHUB_ORIGIN);
    },
  );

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
