import { provideHttpClient } from '@angular/common/http';
import {
  ApplicationInitStatus,
  Component,
  provideZonelessChangeDetection,
  signal,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { TranslocoService } from '@jsverse/transloco';

import { AuthSessionService, type AuthSessionState } from './auth/auth-session.service';
import { TeacherStatusService } from './auth/teacher-status.service';
import { provideKnowhubI18n } from './i18n/provide-knowhub-i18n';
import { App } from './app';

/** Route-matched stub so `router.navigateByUrl` resolves a real `NavigationEnd` and
 * `routerLinkActive` has something to compare against — the header's nav links otherwise
 * point at real feature routes this spec has no business loading (phase-7.5/D1). */
@Component({ selector: 'app-d1-nav-stub', template: '' })
class D1NavStubComponent {}

/** Minimal `MediaQueryList` stand-in for `App`'s `(min-width: 640px)` query — the test
 * bed's DOM shim has no real `matchMedia` (same finding as `admin-shell.component.spec.ts`),
 * so every test that constructs `App` must stub it first or the constructor's
 * `window.matchMedia(SM_MEDIA_QUERY)` call throws. */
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

  dispatchChange(matches: boolean): void {
    this.matches = matches;
    for (const listener of this.listeners) {
      listener({ matches } as MediaQueryListEvent);
    }
  }
}

const REAL_MATCH_MEDIA: typeof window.matchMedia | undefined = window.matchMedia;

/** Stubs `window.matchMedia` for the `(min-width: 640px)` query, defaulting to
 * `mobile: false` (i.e. `sm`+, this app's real default screen) — pass `{ mobile: true }`
 * to flip it below `sm` for a test. Restored in the file-wide `afterEach` below. */
function stubMatchMedia(mobile: boolean): FakeMediaQueryList {
  const mediaQueryList = new FakeMediaQueryList(!mobile);
  window.matchMedia = (() =>
    mediaQueryList as unknown as MediaQueryList) as typeof window.matchMedia;
  return mediaQueryList;
}

afterEach(() => {
  window.matchMedia = REAL_MATCH_MEDIA as typeof window.matchMedia;
});

describe('App', () => {
  beforeEach(async () => {
    stubMatchMedia(false);
    await TestBed.configureTestingModule({
      imports: [App],
      providers: [
        provideZonelessChangeDetection(),
        provideRouter([{ path: 'content', component: D1NavStubComponent }]),
        provideHttpClient(),
        ...provideKnowhubI18n(),
      ],
    }).compileComponents();
    await TestBed.inject(ApplicationInitStatus).donePromise;
  });

  it('should create the app', () => {
    const fixture = TestBed.createComponent(App);
    expect(fixture.componentInstance).toBeTruthy();
  });

  it('renders shared i18n strings for the active locale', () => {
    const transloco = TestBed.inject(TranslocoService);

    transloco.setActiveLang('uz');
    expect(transloco.translate('common.languageSwitcher.label')).toBe('Til');
    expect(transloco.translate('common.appName')).toBe('KnowHub');

    transloco.setActiveLang('en');
    expect(transloco.translate('common.languageSwitcher.label')).toBe('Language');
  });

  it('renders the header search affordance and the footer nav (phase-7.5/D1)', async () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    await new Promise((resolve) => setTimeout(resolve, 0));
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;

    expect(host.querySelector('header a[href^="/search"]')).not.toBeNull();
    expect(host.querySelector('footer a[href^="/content"]')).not.toBeNull();
    expect(host.querySelector('footer')?.textContent).toContain('KnowHub');
  });

  it('keeps the header sticky above the CDK overlay layer (phase-7.5/F11)', () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    const header = host.querySelector('header');

    // Sticky, not fixed: the header stays in normal flow so the document (not an inner
    // box) scrolls beneath it — `top-0` pins it to the viewport once it would otherwise
    // scroll past. `z-40` clears ordinary content but stays well under the CDK overlay
    // container's z-index 1000, so menus like the language switcher still render above it
    // without the header needing to know about them.
    expect(header?.className).toContain('sticky');
    expect(header?.className).toContain('top-0');
    expect(header?.className).toContain('z-40');
    expect(header?.className).toContain('bg-surface');
  });

  it('shrinks the header row and right-hand cluster spacing below md, restoring it at md+ (phase-7.5/F13)', () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    const header = host.querySelector('header');
    const row = header?.querySelector(':scope > div');
    const rightCluster = row?.lastElementChild;

    // The overall header row: tighter gap/padding below `md`, unchanged at `md` and up —
    // the F13 fix for the signed-out cluster overflowing at 375px/320px, and its
    // follow-up widening the compact range through the 640px boundary (the nav
    // reappears at `sm` per its own unrelated `sm:flex`, so the cluster itself must
    // stay compact until `md` to leave it room).
    expect(row?.className).toContain('gap-2');
    expect(row?.className).toContain('px-3');
    expect(row?.className).toContain('md:gap-6');
    expect(row?.className).toContain('md:px-6');

    // The right-hand cluster (search / bell / switcher / auth-status) itself.
    expect(rightCluster?.className).toContain('gap-1');
    expect(rightCluster?.className).toContain('md:gap-4');
  });

  it('collapses the search affordance to an icon between md and lg (phase-7.5/F13)', async () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    await new Promise((resolve) => setTimeout(resolve, 0));
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    const searchLinks = Array.from(host.querySelectorAll('header a')).filter((a) =>
      a.getAttribute('href')?.startsWith('/search'),
    );

    // The full search box (input look, "Search…" label) only reappears at `lg` — below
    // that (and down through the 768/900px range where the nav and auth cluster also
    // need the room) it stays hidden.
    const fullBox = searchLinks.find((a) => a.textContent?.trim().length);
    expect(fullBox?.className).toContain('hidden');
    expect(fullBox?.className).toContain('lg:flex');
    expect(fullBox?.className).not.toContain('md:flex');

    // Between md and lg, an icon-only link keeps search one tap away — same aria-label
    // as the full box's own "Search" text, so it stays a real accessible name.
    const iconLink = searchLinks.find((a) => a !== fullBox);
    expect(iconLink?.className).toContain('hidden');
    expect(iconLink?.className).toContain('md:flex');
    expect(iconLink?.className).toContain('lg:hidden');
    expect(iconLink?.getAttribute('aria-label')).toBeTruthy();
  });

  it('marks the matching header nav link active and leaves siblings alone (phase-7.5/D1)', async () => {
    const router = TestBed.inject(Router);
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    await new Promise((resolve) => setTimeout(resolve, 0));
    fixture.detectChanges();

    // The nav links carry `[queryParams]="null | langQueryParams"` (resolves to
    // `{ lang: 'uz' }` for the default locale), and `routerLinkActive`'s default
    // `queryParams: 'subset'` match requires the navigated URL to carry it too.
    await router.navigateByUrl('/content?lang=uz');
    fixture.detectChanges();
    await new Promise((resolve) => setTimeout(resolve, 0));
    fixture.detectChanges();

    const host = fixture.nativeElement as HTMLElement;
    const contentLink = host.querySelector('header nav a[href^="/content"]');
    const libraryLink = host.querySelector('header nav a[href^="/library"]');

    expect(contentLink?.className).toContain('text-ink');
    expect(contentLink?.className).toContain('font-medium');
    expect(libraryLink?.className ?? '').not.toContain('font-medium');
  });
});

/** Route-matched stub for this describe block's own navigation tests — kept separate
 * from `D1NavStubComponent` since this block configures its own `TestBed` module with
 * overridden `AuthSessionService`/`TeacherStatusService` providers. */
@Component({ selector: 'app-f14-nav-stub', template: '' })
class F14NavStubComponent {}

const TEACHER_SESSION: AuthSessionState = {
  user: { id: 'u1', email: 'teacher@example.com', name: 'Teacher', emailVerified: true },
};

async function setupMobileMenu(
  options: { session?: AuthSessionState | null; verified?: boolean; mobile?: boolean } = {},
) {
  stubMatchMedia(options.mobile ?? true);
  await TestBed.configureTestingModule({
    imports: [App],
    providers: [
      provideZonelessChangeDetection(),
      provideRouter([{ path: 'content', component: F14NavStubComponent }]),
      provideHttpClient(),
      ...provideKnowhubI18n(),
      { provide: AuthSessionService, useValue: { session: signal(options.session ?? null) } },
      { provide: TeacherStatusService, useValue: { verified: signal(options.verified ?? false) } },
    ],
  }).compileComponents();
  await TestBed.inject(ApplicationInitStatus).donePromise;
  const fixture = TestBed.createComponent(App);
  fixture.detectChanges();
  await fixture.whenStable();
  fixture.detectChanges();
  const router = TestBed.inject(Router);
  const host = fixture.nativeElement as HTMLElement;
  const menuButton = host.querySelector<HTMLButtonElement>('[data-menu-toggle]')!;
  const panel = host.querySelector<HTMLElement>('#mobile-nav-menu')!;
  return { fixture, host, router, menuButton, panel };
}

describe('App — mobile nav menu (F14)', () => {
  it('renders the menu button and panel as sm:hidden, unchanged at sm+', async () => {
    const { menuButton, panel } = await setupMobileMenu();

    expect(menuButton.className).toContain('sm:hidden');
    expect(panel.className).toContain('sm:hidden');
  });

  it('labels the panel as a landmark distinct from the desktop nav', async () => {
    const { panel } = await setupMobileMenu();

    expect(panel.getAttribute('aria-label')).toBeTruthy();
  });

  it('toggles aria-expanded and the panel inert/aria-hidden state on click', async () => {
    const { fixture, menuButton, panel } = await setupMobileMenu();

    expect(menuButton.getAttribute('aria-expanded')).toBe('false');
    expect(menuButton.getAttribute('aria-controls')).toBe('mobile-nav-menu');
    expect(panel.hasAttribute('inert')).toBe(true);
    expect(panel.getAttribute('aria-hidden')).toBe('true');

    menuButton.click();
    fixture.detectChanges();

    expect(menuButton.getAttribute('aria-expanded')).toBe('true');
    expect(panel.hasAttribute('inert')).toBe(false);
    expect(panel.getAttribute('aria-hidden')).toBeNull();
  });

  it('moves focus to the first panel link on open, and back to the button on Escape', async () => {
    const { fixture, menuButton, panel } = await setupMobileMenu();

    menuButton.click();
    fixture.detectChanges();
    await fixture.whenStable();

    const firstLink = panel.querySelector('a');
    expect(document.activeElement).toBe(firstLink);

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    fixture.detectChanges();
    await fixture.whenStable();

    expect(menuButton.getAttribute('aria-expanded')).toBe('false');
    expect(panel.hasAttribute('inert')).toBe(true);
    expect(document.activeElement).toBe(menuButton);
  });

  it('does not call focus() on the first link until inert has actually been cleared from the DOM', async () => {
    // jsdom does not implement `inert`'s focus-blocking behaviour, so asserting
    // `document.activeElement === firstLink` alone would pass even if `.focus()` ran too
    // early — the real bug the admin drawer's equivalent spec guards against (`effect()`
    // can run before Angular finishes WRITING this tick's `[attr.inert]` removal to the
    // DOM, making `.focus()` a silent no-op in a real browser). Assert the ordering
    // directly: by the moment `.focus()` is actually called, `inert` must already be gone.
    const { fixture, menuButton, panel } = await setupMobileMenu();
    const firstLink = panel.querySelector<HTMLAnchorElement>('a')!;

    let inertWhenFocused: boolean | null = null;
    const focusSpy = vi.spyOn(firstLink, 'focus').mockImplementation(() => {
      inertWhenFocused = panel.hasAttribute('inert');
    });

    menuButton.click();
    fixture.detectChanges();
    await fixture.whenStable();

    expect(focusSpy).toHaveBeenCalled();
    expect(inertWhenFocused).toBe(false);
    focusSpy.mockRestore();
  });

  it('closes on navigation, without stealing focus back to the button (the new page owns it)', async () => {
    const { fixture, router, menuButton } = await setupMobileMenu();

    menuButton.click();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(menuButton.getAttribute('aria-expanded')).toBe('true');

    await router.navigateByUrl('/content');
    fixture.detectChanges();
    await fixture.whenStable();

    expect(menuButton.getAttribute('aria-expanded')).toBe('false');
    // Dismiss-style closes (Escape, outside click, resize) return focus to the button —
    // a navigation-triggered close deliberately does not (owner ruling, F14 follow-up).
    expect(document.activeElement).not.toBe(menuButton);
  });

  it('closes on tapping the link for the already-active route (NavigationSkipped, not NavigationEnd)', async () => {
    const { fixture, router, menuButton, panel } = await setupMobileMenu();

    await router.navigateByUrl('/content');
    fixture.detectChanges();

    menuButton.click();
    fixture.detectChanges();
    expect(menuButton.getAttribute('aria-expanded')).toBe('true');

    // Re-tapping the link for the route we're already on emits `NavigationSkipped`, not
    // `NavigationEnd` — the panel's own `(click)` handler on each link is what actually
    // closes it here, not the `Router.events` subscription.
    const contentLink = panel.querySelector<HTMLAnchorElement>('a[href^="/content"]')!;
    contentLink.click();
    fixture.detectChanges();

    expect(menuButton.getAttribute('aria-expanded')).toBe('false');
  });

  it('closes on a click outside the panel and the button', async () => {
    const { fixture, menuButton } = await setupMobileMenu();

    menuButton.click();
    fixture.detectChanges();
    expect(menuButton.getAttribute('aria-expanded')).toBe('true');

    document.body.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    fixture.detectChanges();

    expect(menuButton.getAttribute('aria-expanded')).toBe('false');
  });

  it('closes when the viewport resizes past sm', async () => {
    const mediaQueryList = stubMatchMedia(true);
    await TestBed.configureTestingModule({
      imports: [App],
      providers: [
        provideZonelessChangeDetection(),
        provideRouter([]),
        provideHttpClient(),
        ...provideKnowhubI18n(),
        { provide: AuthSessionService, useValue: { session: signal(null) } },
        { provide: TeacherStatusService, useValue: { verified: signal(false) } },
      ],
    }).compileComponents();
    await TestBed.inject(ApplicationInitStatus).donePromise;
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    const menuButton = host.querySelector<HTMLButtonElement>('[data-menu-toggle]')!;

    menuButton.click();
    fixture.detectChanges();
    expect(menuButton.getAttribute('aria-expanded')).toBe('true');

    mediaQueryList.dispatchChange(true);
    fixture.detectChanges();

    expect(menuButton.getAttribute('aria-expanded')).toBe('false');
  });

  it('lists the public nav links and Search when signed out, with Sign in / Sign up links', async () => {
    const { panel } = await setupMobileMenu({ session: null });

    expect(panel.querySelector('a[href^="/content"]')).not.toBeNull();
    expect(panel.querySelector('a[href^="/library"]')).not.toBeNull();
    expect(panel.querySelector('a[href^="/leaderboard"]')).not.toBeNull();
    expect(panel.querySelector('a[href^="/search"]')).not.toBeNull();
    expect(panel.querySelector('a[href="/auth/sign-in"]')).not.toBeNull();
    expect(panel.querySelector('a[href="/auth/sign-up"]')).not.toBeNull();
    expect(panel.querySelector('a[href="/author/content"]')).toBeNull();
  });

  it('shows the Author links for a verified teacher session, and hides sign in/up', async () => {
    const { panel } = await setupMobileMenu({ session: TEACHER_SESSION, verified: true });

    expect(panel.querySelector('a[href="/author/content"]')).not.toBeNull();
    expect(panel.querySelector('a[href="/author/library"]')).not.toBeNull();
    expect(panel.querySelector('a[href="/author/paths"]')).not.toBeNull();
    expect(panel.querySelector('a[href="/auth/sign-in"]')).toBeNull();
  });

  it('hides the Author links for a signed-in but unverified teacher session', async () => {
    const { panel } = await setupMobileMenu({ session: TEACHER_SESSION, verified: false });

    expect(panel.querySelector('a[href="/author/content"]')).toBeNull();
  });
});
