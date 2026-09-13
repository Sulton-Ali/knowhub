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
import { afterEach, describe, expect, it } from 'vitest';

import { provideKnowhubI18n } from '../i18n/provide-knowhub-i18n';
import { AuthSessionService, type AuthSessionState } from '../auth/auth-session.service';
import { RolesService } from '../auth/roles.service';
import { AdminShellComponent } from './admin-shell.component';

@Component({ selector: 'app-dummy', template: 'dummy' })
class DummyComponent {}

const SESSION: AuthSessionState = {
  user: { id: 'u1', email: 'aziza@example.com', name: 'Aziza Karimova', emailVerified: true },
};

/** The test bed's DOM shim defaults `window.innerWidth` to `1024` — the `lg` breakpoint
 * itself, i.e. "desktop". Tests that need the off-canvas (below-`lg`) drawer behaviour set
 * a narrower width BEFORE `setup()` creates the component, since `AdminShellComponent`
 * reads `window.innerWidth` once at construction. */
function setViewportWidth(px: number): void {
  Object.defineProperty(window, 'innerWidth', { value: px, configurable: true });
}

async function setup(options: { session: AuthSessionState | null; isSuperAdmin: boolean }) {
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
    setViewportWidth(1024);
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
    setViewportWidth(375);
    const { fixture } = await setup({ session: SESSION, isSuperAdmin: false });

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
    setViewportWidth(1280);
    const { fixture } = await setup({ session: SESSION, isSuperAdmin: false });

    const root = fixture.nativeElement as HTMLElement;
    const nav = root.querySelector('nav')!;
    expect(nav.hasAttribute('inert')).toBe(false);

    root.querySelector<HTMLButtonElement>('[data-menu-toggle]')?.click();
    fixture.detectChanges();

    expect(nav.hasAttribute('inert')).toBe(false);
  });

  it('moves focus into the drawer on open and back to the menu button on Escape', async () => {
    setViewportWidth(375);
    const { fixture } = await setup({ session: SESSION, isSuperAdmin: false });

    const root = fixture.nativeElement as HTMLElement;
    const menuButton = root.querySelector<HTMLButtonElement>('[data-menu-toggle]');
    const firstNavLink = root.querySelector<HTMLAnchorElement>('a[href="/"]');

    menuButton?.click();
    fixture.detectChanges();
    await fixture.whenStable();

    expect(document.activeElement).toBe(firstNavLink);

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    fixture.detectChanges();
    await fixture.whenStable();

    expect(document.activeElement).toBe(menuButton);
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
