import { isPlatformBrowser } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  type ElementRef,
  Injector,
  PLATFORM_ID,
  afterNextRender,
  effect,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { filter } from 'rxjs';

import { AuthSessionService } from './auth/auth-session.service';
import { TeacherStatusService } from './auth/teacher-status.service';
import { AuthStatusComponent } from './auth/auth-status.component';
import { NotificationBellComponent } from './features/notifications/notification-bell.component';
import { LangQueryParamsPipe } from './i18n/lang-query-params.pipe';
import { LanguageSwitcher } from './language-switcher/language-switcher';

/** DOM id for the mobile nav panel — referenced by the menu button's `aria-controls`
 * (F14, `docs/06-ROADMAP.md`). */
const MOBILE_MENU_ID = 'mobile-nav-menu';

/** Tailwind's `sm` breakpoint, as a real media query — the same mechanism the header's
 * own `sm:flex`/`sm:hidden` utilities use, kept in sync via `matchMedia` rather than a
 * one-off `window.innerWidth` read (house pattern: `admin-shell.component.ts`). */
const SM_MEDIA_QUERY = '(min-width: 640px)';

/** The mobile panel's classes are built as one computed string, not a static class plus
 * a `[class.hidden]` binding — a static `flex` alongside a toggled `hidden` would leave
 * both classes present at once, and which wins is a generated-stylesheet ordering
 * question, not something the markup controls (same pitfall `AdminShellComponent`'s
 * `sidebarClass()` comment documents for `translate-x-0`/`-translate-x-full`). */
const PANEL_BASE = 'border-t border-subtle bg-surface px-4 py-3 text-sm sm:hidden';
const PANEL_OPEN = 'flex flex-col gap-1';
const PANEL_CLOSED = 'hidden';

/**
 * Root shell — sticky header (F11), the desktop nav (`sm:flex`) and, below `sm`, a menu
 * button that opens an in-header nav panel (F14). The panel reuses the exact same
 * public-link data as the desktop nav (`navLinks`) and the exact same role gating as
 * `AuthStatusComponent`'s Author links (`TeacherStatusService#verified`) — nothing here
 * re-derives "is this a verified teacher" on its own.
 *
 * Focus/inert handling mirrors `AdminShellComponent`'s off-canvas drawer: opening moves
 * focus to the panel's first link, deferred to `afterNextRender` so the DOM has actually
 * landed the `[attr.inert]` change before a `.focus()` call can no-op against a
 * still-inert target. Closing returns focus to the button only when the close was a
 * dismissal (Escape, an outside click, a resize past `sm`) — a nav-link activation
 * leaves focus alone, since the destination page should own it (owner ruling, F14
 * follow-up). See `closeReason`.
 */
@Component({
  selector: 'app-root',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    TranslocoPipe,
    LanguageSwitcher,
    RouterOutlet,
    RouterLink,
    RouterLinkActive,
    LangQueryParamsPipe,
    AuthStatusComponent,
    NotificationBellComponent,
  ],
  templateUrl: './app.html',
  styleUrl: './app.css',
})
export class App {
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly injector = inject(Injector);
  private readonly platformId = inject(PLATFORM_ID);
  protected readonly auth = inject(AuthSessionService);
  protected readonly teacherStatus = inject(TeacherStatusService);

  protected readonly session = this.auth.session;
  protected readonly teacherVerified = this.teacherStatus.verified;

  /** Footer copyright year. Computed once per app instance — not reactive, matching
   * the rest of the shell (no clock ticking in the header/footer). */
  readonly currentYear = new Date().getFullYear();

  /** Single source of truth for the public nav links — read by both the desktop `<nav>`
   * (`sm:flex`) and the mobile panel, so the two never drift apart. */
  protected readonly navLinks: ReadonlyArray<{ path: string; label: string }> = [
    { path: '/content', label: 'nav.content' },
    { path: '/library', label: 'nav.library' },
    { path: '/leaderboard', label: 'nav.leaderboard' },
  ];

  protected readonly mobileMenuId = MOBILE_MENU_ID;

  /** Mobile nav panel open state, below `sm` only. Always closed on a route change and
   * on resize past `sm` — see the constructor. */
  protected readonly menuOpen = signal(false);

  private readonly menuButtonEl = viewChild<ElementRef<HTMLButtonElement>>('menuButtonEl');
  private readonly menuPanelEl = viewChild<ElementRef<HTMLElement>>('menuPanelEl');

  private readonly smMediaQuery: MediaQueryList | null = isPlatformBrowser(this.platformId)
    ? window.matchMedia(SM_MEDIA_QUERY)
    : null;

  /** The panel is only ever reachable while both open AND below `sm` — at `sm`+ it is
   * `sm:hidden` on its own, and the media-query listener below calls `closeMenu()` the
   * moment the viewport crosses back to `sm`+, so `menuOpen` is already forced `false`
   * there. That listener is the actual guard; this stays a plain "closed" check. */
  protected readonly menuInert = () => !this.menuOpen();

  /** Which kind of close last happened — read by the focus-management `effect()` below
   * to decide whether to return focus to the button (`'dismiss'`: Escape, an outside
   * click, or a resize past `sm`) or to leave focus alone (`'navigate'`: a nav link was
   * activated — the destination page should own focus, not the now-gone button). */
  private closeReason: 'dismiss' | 'navigate' = 'dismiss';

  constructor() {
    this.router.events
      .pipe(
        filter((event) => event instanceof NavigationEnd),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe(() => this.closeMenu('navigate'));

    if (this.smMediaQuery) {
      const onSmChange = (event: MediaQueryListEvent): void => {
        if (event.matches) {
          this.closeMenu();
        }
      };
      this.smMediaQuery.addEventListener('change', onSmChange);
      this.destroyRef.onDestroy(() => this.smMediaQuery?.removeEventListener('change', onSmChange));
    }

    // Focus management (WAI-ARIA disclosure pattern) — see this class's header comment.
    let wasOpen = false;
    effect(() => {
      const isOpen = this.menuOpen();
      if (isOpen && !wasOpen) {
        afterNextRender(
          () => {
            const firstLink = this.menuPanelEl()?.nativeElement.querySelector('a');
            (firstLink as HTMLElement | null)?.focus();
          },
          { injector: this.injector },
        );
      } else if (!isOpen && wasOpen && this.closeReason === 'dismiss') {
        afterNextRender(() => this.menuButtonEl()?.nativeElement.focus(), {
          injector: this.injector,
        });
      }
      wasOpen = isOpen;
    });
  }

  protected menuPanelClass(): string {
    return `${PANEL_BASE} ${this.menuOpen() ? PANEL_OPEN : PANEL_CLOSED}`;
  }

  protected toggleMenu(): void {
    if (this.menuOpen()) {
      this.closeMenu('dismiss');
      return;
    }
    this.menuOpen.set(true);
  }

  /** `reason` drives the focus-management `effect()` above — `'navigate'` (a nav link
   * was activated) leaves focus alone, everything else (`'dismiss'`, the default) returns
   * it to the button. See `closeReason`'s own comment. */
  protected closeMenu(reason: 'dismiss' | 'navigate' = 'dismiss'): void {
    this.closeReason = reason;
    this.menuOpen.set(false);
  }

  /** Closes the panel on a click outside both the panel and the button that opens it —
   * the panel is a plain in-flow header sibling (no dimmed backdrop), so "outside" is
   * answered by containment rather than a click reaching a backdrop element. */
  protected onDocumentClick(event: Event): void {
    if (!this.menuOpen()) {
      return;
    }
    const target = event.target as Node | null;
    if (!target) {
      return;
    }
    const panel = this.menuPanelEl()?.nativeElement;
    const button = this.menuButtonEl()?.nativeElement;
    if (panel?.contains(target) || button?.contains(target)) {
      return;
    }
    this.closeMenu();
  }
}
