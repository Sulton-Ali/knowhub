import { provideHttpClient } from '@angular/common/http';
import { ApplicationInitStatus, Component, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { TranslocoService } from '@jsverse/transloco';

import { provideKnowhubI18n } from './i18n/provide-knowhub-i18n';
import { App } from './app';

/** Route-matched stub so `router.navigateByUrl` resolves a real `NavigationEnd` and
 * `routerLinkActive` has something to compare against — the header's nav links otherwise
 * point at real feature routes this spec has no business loading (phase-7.5/D1). */
@Component({ selector: 'app-d1-nav-stub', template: '' })
class D1NavStubComponent {}

describe('App', () => {
  beforeEach(async () => {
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
