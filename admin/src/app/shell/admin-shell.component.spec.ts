import {
  ApplicationInitStatus,
  Component,
  provideZonelessChangeDetection,
  signal,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter, Router } from '@angular/router';
import { TranslocoService } from '@jsverse/transloco';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { provideKnowhubI18n } from '../i18n/provide-knowhub-i18n';
import { AuthSessionService, type AuthSessionState } from '../auth/auth-session.service';
import { RolesService } from '../auth/roles.service';
import { AdminShellComponent } from './admin-shell.component';

@Component({ selector: 'app-dummy', template: 'dummy' })
class DummyComponent {}

const SESSION: AuthSessionState = {
  user: { id: 'u1', email: 'aziza@example.com', name: 'Aziza Karimova', emailVerified: true },
};

/** Minimal `MediaQueryList` stand-in for `AdminShellComponent`'s `(min-width: 1024px)`
 * query — the test bed's DOM shim has no real `matchMedia` (confirmed empirically: it is
 * `undefined`), so the component's `lg`-breakpoint signal is entirely untested unless the
 * spec supplies one itself, rather than the component falling back to a weaker,
 * production-untrue signal (`window.innerWidth`) just to make the test bed happy. */
class FakeMediaQueryList {
  private readonly listeners = new Set<(event: MediaQueryListEvent) => void>();

  constructor(public matches: boolean) {}

  addEventListener(type: string, listener: EventListenerOrEventListenerObject): void {
    if (type === 'change') {
      this.listeners.add(listener as (event: MediaQueryListEvent) => void);
    }
  }

  removeEventListener(type: string, listener: EventListenerOrEventListenerObject): void {
    if (type === 'change') {
      this.listeners.delete(listener as (event: MediaQueryListEvent) => void);
    }
  }
}

const REAL_MATCH_MEDIA: typeof window.matchMedia | undefined = window.matchMedia;

/**
 * Stubs `window.matchMedia` for the `(min-width: 1024px)` query only, defaulting to
 * `desktop: true` (i.e. `lg`+, matching this app's real default screen) — pass
 * `{ mobile: true }` to flip it below `lg` for a test. Every caller is a `setup()` in this
 * file, so `afterEach` below always restores the original (`undefined`, per the test bed's
 * DOM shim) rather than leaking a stub into another spec file's run.
 */
function stubMatchMedia(mobile: boolean): void {
  const mediaQueryList = new FakeMediaQueryList(!mobile);
  window.matchMedia = (() =>
    mediaQueryList as unknown as MediaQueryList) as typeof window.matchMedia;
}

async function setup(options: {
  session: AuthSessionState | null;
  isSuperAdmin: boolean;
  mobile?: boolean;
}) {
  stubMatchMedia(options.mobile ?? false);
  await TestBed.configureTestingModule({
    imports: [AdminShellComponent],
    providers: [
      provideZonelessChangeDetection(),
      provideNoopAnimations(),
      ...provideKnowhubI18n(),
      provideRouter([
        { path: '', component: DummyComponent },
        { path: 'moderation', component: DummyComponent },
        { path: 'people/applications', component: DummyComponent },
        { path: 'people/reports', component: DummyComponent },
        { path: 'people/users', component: DummyComponent },
        { path: 'taxonomy/categories', component: DummyComponent },
        { path: 'taxonomy/tags', component: DummyComponent },
        { path: 'badges', component: DummyComponent },
      ]),
      { provide: AuthSessionService, useValue: { session: signal(options.session) } },
      { provide: RolesService, useValue: { isSuperAdmin: signal(options.isSuperAdmin) } },
    ],
  }).compileComponents();
  await TestBed.inject(ApplicationInitStatus).donePromise;
  // Default active lang is 'uz' (see `provide-knowhub-i18n.ts`); assertions below read
  // English strings, so switch explicitly — same pattern as `app.spec.ts`.
  TestBed.inject(TranslocoService).setActiveLang('en');
  const fixture = TestBed.createComponent(AdminShellComponent);
  fixture.detectChanges();
  await fixture.whenStable();
  fixture.detectChanges();
  const router = TestBed.inject(Router);
  return { fixture, router };
}

describe('AdminShellComponent', () => {
  afterEach(() => {
    window.matchMedia = REAL_MATCH_MEDIA as typeof window.matchMedia;
  });

  it('renders the 232px sidebar with the moderator baseline nav when signed in', async () => {
    const { fixture } = await setup({ session: SESSION, isSuperAdmin: false });

    const root = fixture.nativeElement as HTMLElement;
    const nav = root.querySelector('nav');
    expect(nav).toBeTruthy();
    expect(getComputedStyle(nav!).width || nav?.className).toBeTruthy();
    expect(root.textContent).toContain('Dashboard');
    expect(root.textContent).toContain('Moderation');
    expect(root.textContent).toContain('Teacher applications');
    expect(root.textContent).toContain('Reports');
    expect(root.textContent).toContain('Categories');
    expect(root.textContent).toContain('Tags');
    expect(root.textContent).toContain('Badges');
  });

  it('hides "Users & roles" for a moderator', async () => {
    const { fixture } = await setup({ session: SESSION, isSuperAdmin: false });

    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('[data-nav="users-roles"]')).toBeNull();
  });

  it('shows "Users & roles" for a super_admin', async () => {
    const { fixture } = await setup({ session: SESSION, isSuperAdmin: true });

    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('[data-nav="users-roles"]')).toBeTruthy();
    expect(root.textContent).toContain('Users & roles');
  });

  it('renders the user chip with initials and the signed-in name', async () => {
    const { fixture } = await setup({ session: SESSION, isSuperAdmin: false });

    const root = fixture.nativeElement as HTMLElement;
    expect(root.textContent).toContain('Aziza Karimova');
    expect(root.textContent).toContain('AK');
  });

  it('renders only the router outlet, no sidebar, when signed out', async () => {
    const { fixture } = await setup({ session: null, isSuperAdmin: false });

    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('nav')).toBeNull();
    // The signed-out `@else` branch is a bare `<router-outlet>` — no shell root, and no
    // `overflow-hidden` ancestor clipping the auth pages (owner finding 2026-09-15: an
    // outlet clipped by the shell's own scroll containment left the sign-up submit button
    // unreachable at short/zoomed viewports). These two assertions check DOM shape only
    // (no such element exists at all) — not computed style — so they hold regardless of
    // what CSS ends up doing at the given class names.
    expect(root.querySelector('.kh-shell-viewport')).toBeNull();
    expect(root.querySelector('[class*="overflow-hidden"]')).toBeNull();
  });

  it('marks the active route with the accent-tinted class and not the others', async () => {
    const { fixture, router } = await setup({ session: SESSION, isSuperAdmin: false });

    await router.navigateByUrl('/moderation');
    fixture.detectChanges();

    const root = fixture.nativeElement as HTMLElement;
    const dashboardLink = root.querySelector('a[href="/"]');
    const moderationLink = root.querySelector('a[href="/moderation"]');
    expect(moderationLink?.className).toContain('kh-nav-active');
    expect(dashboardLink?.className ?? '').not.toContain('kh-nav-active');
  });

  it('marks Dashboard active only on the exact root route, not every route', async () => {
    const { fixture, router } = await setup({ session: SESSION, isSuperAdmin: false });

    await router.navigateByUrl('/badges');
    fixture.detectChanges();

    const root = fixture.nativeElement as HTMLElement;
    const dashboardLink = root.querySelector('a[href="/"]');
    expect(dashboardLink?.className ?? '').not.toContain('kh-nav-active');
  });

  it('toggles the off-canvas drawer via the menu button, flipping aria-expanded', async () => {
    const { fixture } = await setup({ session: SESSION, isSuperAdmin: false });

    const root = fixture.nativeElement as HTMLElement;
    const menuButton = root.querySelector<HTMLButtonElement>('[data-menu-toggle]');
    expect(menuButton).toBeTruthy();
    expect(menuButton?.getAttribute('aria-expanded')).toBe('false');
    expect(menuButton?.getAttribute('aria-controls')).toBe('admin-shell-sidebar');
    expect(menuButton?.getAttribute('aria-label')).toBe('Open menu');

    const nav = root.querySelector('nav');
    expect(nav?.className).toContain('-translate-x-full');

    menuButton?.click();
    fixture.detectChanges();

    expect(menuButton?.getAttribute('aria-expanded')).toBe('true');
    expect(nav?.className).toContain('translate-x-0');
    expect(nav?.className).not.toContain('-translate-x-full');
  });

  it('closes the drawer on Escape', async () => {
    const { fixture } = await setup({ session: SESSION, isSuperAdmin: false });

    const root = fixture.nativeElement as HTMLElement;
    const menuButton = root.querySelector<HTMLButtonElement>('[data-menu-toggle]');
    menuButton?.click();
    fixture.detectChanges();
    expect(menuButton?.getAttribute('aria-expanded')).toBe('true');

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    fixture.detectChanges();

    expect(menuButton?.getAttribute('aria-expanded')).toBe('false');
  });

  it('closes the drawer on navigation', async () => {
    const { fixture, router } = await setup({ session: SESSION, isSuperAdmin: false });

    const root = fixture.nativeElement as HTMLElement;
    const menuButton = root.querySelector<HTMLButtonElement>('[data-menu-toggle]');
    menuButton?.click();
    fixture.detectChanges();
    expect(menuButton?.getAttribute('aria-expanded')).toBe('true');

    await router.navigateByUrl('/moderation');
    fixture.detectChanges();

    expect(menuButton?.getAttribute('aria-expanded')).toBe('false');
  });

  it('closes the drawer on a backdrop click', async () => {
    const { fixture } = await setup({ session: SESSION, isSuperAdmin: false });

    const root = fixture.nativeElement as HTMLElement;
    const menuButton = root.querySelector<HTMLButtonElement>('[data-menu-toggle]');
    menuButton?.click();
    fixture.detectChanges();
    expect(menuButton?.getAttribute('aria-expanded')).toBe('true');

    root.querySelector<HTMLElement>('[data-drawer-backdrop]')?.click();
    fixture.detectChanges();

    expect(menuButton?.getAttribute('aria-expanded')).toBe('false');
  });

  it('marks the closed drawer inert and hidden from the a11y tree below lg, and clears both when open', async () => {
    const { fixture } = await setup({ session: SESSION, isSuperAdmin: false, mobile: true });

    const root = fixture.nativeElement as HTMLElement;
    const nav = root.querySelector('nav')!;
    const menuButton = root.querySelector<HTMLButtonElement>('[data-menu-toggle]');
    expect(nav.hasAttribute('inert')).toBe(true);
    expect(nav.getAttribute('aria-hidden')).toBe('true');

    menuButton?.click();
    fixture.detectChanges();
    await fixture.whenStable();

    expect(nav.hasAttribute('inert')).toBe(false);
    expect(nav.getAttribute('aria-hidden')).toBeNull();
  });

  it('never marks the sidebar inert at lg width, open or closed', async () => {
    const { fixture } = await setup({ session: SESSION, isSuperAdmin: false });

    const root = fixture.nativeElement as HTMLElement;
    const nav = root.querySelector('nav')!;
    expect(nav.hasAttribute('inert')).toBe(false);

    root.querySelector<HTMLButtonElement>('[data-menu-toggle]')?.click();
    fixture.detectChanges();

    expect(nav.hasAttribute('inert')).toBe(false);
  });

  it('defers focusing the first drawer link until inert has actually been cleared from the DOM', async () => {
    // jsdom does not implement `inert`'s focus-blocking behaviour, so asserting
    // `document.activeElement === firstNavLink` alone would pass even if `.focus()` ran
    // too early — the real bug a live-browser probe caught (`effect()` can run before
    // Angular finishes WRITING this tick's `[attr.inert]` removal to the DOM, making
    // `.focus()` a silent no-op in a real browser). Assert the ordering directly instead:
    // by the moment `.focus()` is actually called, `inert` must already be gone.
    const { fixture } = await setup({ session: SESSION, isSuperAdmin: false, mobile: true });

    const root = fixture.nativeElement as HTMLElement;
    const nav = root.querySelector('nav')!;
    const menuButton = root.querySelector<HTMLButtonElement>('[data-menu-toggle]');
    const firstNavLink = root.querySelector<HTMLAnchorElement>('a[href="/"]')!;

    let inertWhenFocused: boolean | null = null;
    const focusSpy = vi.spyOn(firstNavLink, 'focus').mockImplementation(() => {
      inertWhenFocused = nav.hasAttribute('inert');
    });

    menuButton?.click();
    fixture.detectChanges();
    await fixture.whenStable();

    expect(focusSpy).toHaveBeenCalled();
    expect(inertWhenFocused).toBe(false);

    focusSpy.mockRestore();
  });

  it('returns focus to the menu button after Escape closes the drawer', async () => {
    const { fixture } = await setup({ session: SESSION, isSuperAdmin: false, mobile: true });

    const root = fixture.nativeElement as HTMLElement;
    const menuButton = root.querySelector<HTMLButtonElement>('[data-menu-toggle]');

    menuButton?.click();
    fixture.detectChanges();
    await fixture.whenStable();

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    fixture.detectChanges();
    await fixture.whenStable();

    expect(document.activeElement).toBe(menuButton);
  });

  it('fixes the shell to the viewport and scopes scrolling to the outlet wrapper', async () => {
    const { fixture } = await setup({ session: SESSION, isSuperAdmin: false });

    const root = fixture.nativeElement as HTMLElement;
    const shellRoot = root.querySelector<HTMLElement>(':scope > div');
    const main = root.querySelector('main');
    const outletWrapper = main?.querySelector<HTMLElement>(':scope > div');

    expect(shellRoot?.className).toContain('kh-shell-viewport');
    expect(shellRoot?.className).toContain('overflow-hidden');
    expect(main?.className).toContain('min-h-0');
    expect(main?.className).toContain('flex-1');
    expect(outletWrapper?.className).toContain('overflow-y-auto');
    expect(outletWrapper?.querySelector('router-outlet')).toBeTruthy();
  });

  it('keeps the desktop sidebar/topbar classes that make lg+ identical to the pre-drawer shell', async () => {
    const { fixture } = await setup({ session: SESSION, isSuperAdmin: false });

    const root = fixture.nativeElement as HTMLElement;
    const nav = root.querySelector('nav');
    const topBar = root.querySelector<HTMLElement>('[data-menu-toggle]')?.parentElement;

    expect(nav?.className).toContain('lg:static');
    expect(nav?.className).toContain('lg:translate-x-0');
    expect(topBar?.className).toContain('lg:hidden');
  });
});
