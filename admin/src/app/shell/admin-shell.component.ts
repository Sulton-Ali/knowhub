import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  type ElementRef,
  Injector,
  afterNextRender,
  computed,
  effect,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { filter } from 'rxjs';

import { LanguageSwitcherComponent } from './language-switcher.component';
import { userInitials } from './user-initials.util';
import { AuthSessionService } from '../auth/auth-session.service';
import { RolesService } from '../auth/roles.service';
import { BTN_ICON } from '../shared/buttons';

/** DOM id for the sidebar/drawer `<nav>` — referenced by the mobile menu button's
 * `aria-controls` (`docs/06-ROADMAP.md` Phase 7.5 E5). */
const SIDEBAR_ID = 'admin-shell-sidebar';

/** Tailwind's `lg` breakpoint, as a real media query — kept in sync with `SIDEBAR_BASE`'s
 * `lg:` utilities via `matchMedia`, not a one-off `window.innerWidth` read: a media query
 * is the same mechanism the CSS itself uses, so there is no risk of the two disagreeing at
 * the boundary. The test bed stubs `window.matchMedia` (`admin-shell.component.spec.ts`)
 * rather than the component falling back to a different, weaker signal for tests. */
const LG_MEDIA_QUERY = '(min-width: 1024px)';

/** Below `lg` (1024px) the sidebar is an off-canvas drawer, translated fully out of view
 * and slid in with `translate-x-0`; at `lg`+ it reverts to the original static, always
 * visible sidebar (`lg:static lg:translate-x-0`) exactly as it rendered before this
 * responsive pass — see this component's own header comment. Built as one computed class
 * string, not `[class.x]` bindings, for the same reason `navRowClass()` is (see the
 * `NAV_ROW_*` comment above): two `[class.x]` bindings toggling the same `transform`
 * property (`translate-x-0` / `-translate-x-full`) would fight over cascade order instead
 * of being mutually exclusive.
 *
 * `overflow-hidden overscroll-none` (F10 follow-up, owner finding 2026-09-15): below `lg`
 * this element is `position: fixed`, and a wheel event over it does NOT respect
 * `overscroll-behavior: none` set on an ANCESTOR (confirmed live: the shell root already
 * carries it and desktop is fine, but with the drawer open a wheel over this fixed nav
 * still scrolled the document). A `fixed` box's scroll-chain apparently doesn't route
 * through its DOM ancestors the normal way — so the containment has to sit on the fixed
 * box itself. Kept `position: fixed` untouched rather than switching to `absolute`
 * (equally effective here since the containing block never scrolls either way) to leave
 * the drawer's positioning exactly as it was. */
const SIDEBAR_BASE =
  'fixed inset-y-0 left-0 z-50 box-border flex h-full w-[232px] shrink-0 flex-col border-r ' +
  'overflow-hidden overscroll-none border-[var(--kh-color-border)] bg-[var(--kh-color-sidebar)] ' +
  'p-3 shadow-xl transition-transform duration-200 ease-in-out lg:static lg:z-auto ' +
  'lg:translate-x-0 lg:shadow-none';
const SIDEBAR_OPEN = 'translate-x-0';
const SIDEBAR_CLOSED = '-translate-x-full';

/** Shared classes for every sidebar nav row — active vs. inactive only differs in the
 * trailing color/weight classes appended by `navRowClass()`. Kept as a plain string
 * (not `[class.x]` bindings) because several classes carry `[...]` Tailwind arbitrary
 * values, which is unambiguous inside a single interpolated string but awkward as an
 * Angular `[class.name]` binding name. */
const NAV_ROW_BASE =
  'flex items-center gap-[10px] rounded-[var(--kh-radius-control)] px-[10px] py-2 ' +
  'text-kh-base transition-colors';
const NAV_ROW_ACTIVE =
  'kh-nav-active bg-[var(--kh-color-accent-subtle)] text-[var(--kh-color-accent)] font-medium';
const NAV_ROW_INACTIVE =
  'text-[var(--kh-color-text-2)] font-normal hover:bg-[var(--kh-color-subtle)]';

/**
 * The admin console shell — sidebar nav (Phase 7.5 C1, `docs/06-ROADMAP.md`) replacing
 * the old toolbar. Layout, tokens and icons are copied from the owner-approved mockups
 * (`Main.dc.html` / `AdminDashboard.dc.html`); every icon keeps its mockup path data but
 * uses `stroke="currentColor"` instead of a hard-coded stroke hex, so the active/inactive
 * color comes from the row's own text color (`navRowClass()`) instead of duplicating each
 * icon twice.
 *
 * Role-aware nav: `RolesService.isSuperAdmin()` gates "Users & roles" only — every other
 * item renders for any signed-in moderator/super_admin alike, matching what the server
 * already enforces per route (`docs/05-API.md` § Moderation (admin panel)). This is a UX
 * nicety, not the access boundary; see `RolesService`'s own header comment.
 *
 * No moderation queue-depth badge: the mockup shows one next to "Moderation", but nothing
 * in this shell already holds that count (`DashboardApiService.getStats()` is
 * dashboard-page-scoped, fetched only once you're on that page) and the task for this
 * slice is explicit that a shell-wide badge must not add a new fetch of its own. Left for
 * a later phase (C2) to wire once there is a shared queue-depth signal to read.
 */
@Component({
  selector: 'app-admin-shell',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, RouterLinkActive, RouterOutlet, TranslocoPipe, LanguageSwitcherComponent],
  template: `
    @if (session(); as activeSession) {
      <div
        class="kh-shell-viewport flex overflow-hidden overscroll-none"
        (document:keydown.escape)="closeDrawer()"
      >
        @if (drawerOpen()) {
          <div
            class="fixed inset-0 z-40 overflow-hidden overscroll-none bg-black/30 lg:hidden"
            data-drawer-backdrop
            aria-hidden="true"
            (click)="closeDrawer()"
          ></div>
        }
        <nav
          [id]="sidebarId"
          [class]="sidebarClass()"
          [attr.inert]="sidebarInert() ? '' : null"
          [attr.aria-hidden]="sidebarInert() ? 'true' : null"
        >
          <div class="flex shrink-0 items-center gap-[10px] px-[10px] pt-1 pb-5">
            <div
              class="flex h-7 w-7 items-center justify-center rounded-[8px] bg-[var(--kh-color-accent)]"
            >
              <svg
                width="16"
                height="16"
                viewBox="0 0 16 16"
                fill="none"
                stroke="#ffffff"
                stroke-width="1.8"
                aria-hidden="true"
              >
                <path d="M3 12.5 V4 C3 3.4 3.4 3 4 3 H7.5 V13 H4 C3.4 13 3 12.9 3 12.5 Z"></path>
                <path
                  d="M13 12.5 V4 C13 3.4 12.6 3 12 3 H8.5 V13 H12 C12.6 13 13 12.9 13 12.5 Z"
                ></path>
              </svg>
            </div>
            <div class="text-[15px] font-semibold tracking-[-0.01em]">
              {{ 'common.appName' | transloco }}
              <span class="text-[12px] font-normal text-[var(--kh-color-text-3)]">{{
                'adminShell.brandSuffix' | transloco
              }}</span>
            </div>
          </div>

          <div class="flex min-h-0 flex-1 flex-col overflow-y-auto">
            <div class="flex flex-col gap-[2px]">
              <a
                #firstDrawerLink
                routerLink="/"
                routerLinkActive
                [routerLinkActiveOptions]="{ exact: true }"
                #dashboardActive="routerLinkActive"
                [class]="dashboardActive.isActive ? navRowClass(true) : navRowClass(false)"
              >
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 18 18"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.5"
                  aria-hidden="true"
                >
                  <rect x="2.5" y="2.5" width="5.5" height="5.5" rx="1.5"></rect>
                  <rect x="10" y="2.5" width="5.5" height="5.5" rx="1.5"></rect>
                  <rect x="2.5" y="10" width="5.5" height="5.5" rx="1.5"></rect>
                  <rect x="10" y="10" width="5.5" height="5.5" rx="1.5"></rect>
                </svg>
                {{ 'dashboard.navLink' | transloco }}
              </a>
              <a
                routerLink="/moderation"
                routerLinkActive
                #moderationActive="routerLinkActive"
                [class]="navRowClass(moderationActive.isActive)"
              >
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 18 18"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.5"
                  aria-hidden="true"
                >
                  <path
                    d="M9 2.5 L14.5 5 V9 C14.5 12 12.5 14.5 9 15.5 C5.5 14.5 3.5 12 3.5 9 V5 Z"
                  ></path>
                  <path d="M6.8 9 L8.3 10.5 L11.3 7.5"></path>
                </svg>
                {{ 'moderation.navLink' | transloco }}
              </a>
            </div>

            <div
              class="px-[10px] pt-[18px] pb-[6px] text-[11px] font-semibold tracking-[0.06em] text-[var(--kh-color-text-3)] uppercase"
            >
              {{ 'adminShell.sectionPeople' | transloco }}
            </div>
            <div class="flex flex-col gap-[2px]">
              <a
                routerLink="/people/applications"
                routerLinkActive
                #applicationsActive="routerLinkActive"
                [class]="navRowClass(applicationsActive.isActive)"
              >
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 18 18"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.5"
                  aria-hidden="true"
                >
                  <path d="M3 14 C3 11.5 5 10.5 7 10.5 C9 10.5 11 11.5 11 14"></path>
                  <circle cx="7" cy="6" r="2.5"></circle>
                  <path d="M12 8.5 C13.5 8.8 15 9.8 15 12"></path>
                  <path d="M11 3.6 C12.2 3.9 13 4.9 13 6"></path>
                </svg>
                {{ 'teacherApplications.navLink' | transloco }}
              </a>
              <a
                routerLink="/people/reports"
                routerLinkActive
                #reportsActive="routerLinkActive"
                [class]="navRowClass(reportsActive.isActive)"
              >
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 18 18"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.5"
                  aria-hidden="true"
                >
                  <path d="M4 3 V15"></path>
                  <path d="M4 3.5 H13.5 L11.5 6.5 L13.5 9.5 H4"></path>
                </svg>
                {{ 'reports.navLink' | transloco }}
              </a>
              @if (roles.isSuperAdmin()) {
                <a
                  routerLink="/people/users"
                  routerLinkActive
                  #usersActive="routerLinkActive"
                  data-nav="users-roles"
                  [class]="navRowClass(usersActive.isActive)"
                >
                  <svg
                    width="18"
                    height="18"
                    viewBox="0 0 18 18"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="1.5"
                    aria-hidden="true"
                  >
                    <circle cx="9" cy="6" r="2.5"></circle>
                    <path d="M4.5 14.5 C4.5 12 6.5 10.8 9 10.8 C11.5 10.8 13.5 12 13.5 14.5"></path>
                  </svg>
                  {{ 'roles.navLink' | transloco }}
                </a>
              }
            </div>

            <div
              class="px-[10px] pt-[18px] pb-[6px] text-[11px] font-semibold tracking-[0.06em] text-[var(--kh-color-text-3)] uppercase"
            >
              {{ 'adminShell.sectionCatalog' | transloco }}
            </div>
            <div class="flex flex-col gap-[2px]">
              <a
                routerLink="/taxonomy/categories"
                routerLinkActive
                #categoriesActive="routerLinkActive"
                [class]="navRowClass(categoriesActive.isActive)"
              >
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 18 18"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.5"
                  aria-hidden="true"
                >
                  <rect x="3" y="3" width="12" height="12" rx="2"></rect>
                  <path d="M3 7.5 H15"></path>
                  <path d="M7.5 7.5 V15"></path>
                </svg>
                {{ 'taxonomyAdmin.categories.navLink' | transloco }}
              </a>
              <a
                routerLink="/taxonomy/tags"
                routerLinkActive
                #tagsActive="routerLinkActive"
                [class]="navRowClass(tagsActive.isActive)"
              >
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 18 18"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.5"
                  aria-hidden="true"
                >
                  <path d="M3 8 V4 C3 3.4 3.4 3 4 3 H8 L15 10 L10 15 Z"></path>
                  <circle cx="6.2" cy="6.2" r="0.9"></circle>
                </svg>
                {{ 'taxonomyAdmin.tags.navLink' | transloco }}
              </a>
              <a
                routerLink="/badges"
                routerLinkActive
                #badgesActive="routerLinkActive"
                [class]="navRowClass(badgesActive.isActive)"
              >
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 18 18"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.5"
                  aria-hidden="true"
                >
                  <circle cx="9" cy="7" r="4"></circle>
                  <path d="M6.5 10.5 L5.5 15.5 L9 13.5 L12.5 15.5 L11.5 10.5"></path>
                </svg>
                {{ 'badgesAdmin.navLink' | transloco }}
              </a>
            </div>
          </div>

          <div
            class="mt-auto flex shrink-0 items-center gap-[10px] border-t border-[var(--kh-color-border)] px-[10px] pt-3"
          >
            <div
              class="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-full bg-[var(--kh-color-accent-avatar-bg)] text-[12px] font-semibold text-[var(--kh-color-accent-hover)]"
            >
              {{ initials() }}
            </div>
            <div class="flex min-w-0 flex-col">
              <div class="truncate text-[13px] font-medium">{{ activeSession.user.name }}</div>
              <div class="flex items-center gap-1 text-[11px] text-[var(--kh-color-text-3)]">
                <app-language-switcher />
                <button
                  type="button"
                  class="cursor-pointer text-[11px] text-[var(--kh-color-text-3)] hover:text-[var(--kh-color-accent)]"
                  [disabled]="signingOut()"
                  (click)="signOut()"
                >
                  {{ 'auth.signOut' | transloco }}
                </button>
              </div>
            </div>
          </div>
        </nav>

        <div class="flex min-h-0 min-w-0 flex-1 flex-col bg-[var(--kh-color-page)]">
          <div
            class="flex shrink-0 items-center gap-3 border-b border-[var(--kh-color-border)] bg-[var(--kh-color-surface)] px-4 py-3 lg:hidden"
          >
            <button
              #menuButtonEl
              type="button"
              data-menu-toggle
              [attr.aria-expanded]="drawerOpen()"
              [attr.aria-controls]="sidebarId"
              [attr.aria-label]="'adminShell.menuButton' | transloco"
              [class]="BTN_ICON"
              (click)="toggleDrawer()"
            >
              <svg
                width="20"
                height="20"
                viewBox="0 0 20 20"
                fill="none"
                stroke="currentColor"
                stroke-width="1.5"
                aria-hidden="true"
              >
                <path d="M3 6 H17 M3 10 H17 M3 14 H17"></path>
              </svg>
            </button>
            <span class="text-[15px] font-semibold tracking-[-0.01em]">
              {{ 'common.appName' | transloco }}
            </span>
          </div>

          <main class="flex min-h-0 flex-1 flex-col">
            <div class="min-h-0 flex-1 overflow-y-auto px-4 py-8 sm:px-6 lg:px-8">
              <router-outlet />
            </div>
          </main>
        </div>
      </div>
    } @else {
      <router-outlet />
    }
  `,
})
export class AdminShellComponent {
  private readonly auth = inject(AuthSessionService);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly injector = inject(Injector);
  protected readonly roles = inject(RolesService);

  protected readonly sidebarId = SIDEBAR_ID;
  protected readonly BTN_ICON = BTN_ICON;

  private readonly menuButtonEl = viewChild<ElementRef<HTMLButtonElement>>('menuButtonEl');
  private readonly firstDrawerLink = viewChild<ElementRef<HTMLAnchorElement>>('firstDrawerLink');

  readonly session = this.auth.session;
  readonly signingOut = signal(false);

  /** Off-canvas drawer open state, `lg`-and-below only — see `SIDEBAR_BASE`'s comment.
   * Always closed on a route change, so navigating from a nav link doesn't leave the
   * drawer covering the newly-loaded page. */
  protected readonly drawerOpen = signal(false);

  private readonly lgMediaQuery: MediaQueryList | null =
    typeof window === 'undefined' ? null : window.matchMedia(LG_MEDIA_QUERY);

  /** `true` below the `lg` breakpoint — see `LG_MEDIA_QUERY`'s comment. Read at
   * construction and kept in sync via the media query's own `change` event. */
  private readonly isBelowLg = signal(this.lgMediaQuery ? !this.lgMediaQuery.matches : false);

  /** The drawer is only ever `inert` (and hidden from the a11y tree) while it is BOTH
   * closed AND off-canvas — at `lg`+ the sidebar is the static, always-visible one and
   * must stay reachable regardless of `drawerOpen`'s (irrelevant, at that width) value. */
  protected readonly sidebarInert = computed(() => !this.drawerOpen() && this.isBelowLg());

  readonly initials = () => userInitials(this.session()?.user.name ?? '');

  constructor() {
    this.router.events
      .pipe(
        filter((event) => event instanceof NavigationEnd),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe(() => this.closeDrawer());

    if (this.lgMediaQuery) {
      const onLgChange = (event: MediaQueryListEvent): void => this.isBelowLg.set(!event.matches);
      this.lgMediaQuery.addEventListener('change', onLgChange);
      this.destroyRef.onDestroy(() => this.lgMediaQuery?.removeEventListener('change', onLgChange));
    }

    // Focus management (WAI-ARIA dialog pattern, applied to this off-canvas nav): opening
    // moves focus into the drawer so a keyboard/screen-reader user isn't left focused on
    // a now-inert menu button; closing — however it happens (Escape, backdrop click, a nav
    // link's own navigation) — returns focus to the control that owns the drawer's open
    // state, never leaving focus stranded on an element `sidebarInert` just made `inert`.
    //
    // The actual `.focus()` call is deferred to `afterNextRender` (house pattern:
    // `auth/verify-email.component.ts`), not called straight from this `effect()` — an
    // `effect()` callback can run before Angular has finished WRITING this same tick's
    // `[attr.inert]` change to the DOM (review finding, live-probed with a real Enter
    // keypress: `.focus()` was a silent no-op because the target was still `inert` at the
    // moment it ran). `afterNextRender` only fires once that render has actually landed.
    let wasOpen = false;
    effect(() => {
      const isOpen = this.drawerOpen();
      if (isOpen && !wasOpen) {
        afterNextRender(() => this.firstDrawerLink()?.nativeElement.focus(), {
          injector: this.injector,
        });
      } else if (!isOpen && wasOpen) {
        afterNextRender(() => this.menuButtonEl()?.nativeElement.focus(), {
          injector: this.injector,
        });
      }
      wasOpen = isOpen;
    });
  }

  protected navRowClass(active: boolean): string {
    return `${NAV_ROW_BASE} ${active ? NAV_ROW_ACTIVE : NAV_ROW_INACTIVE}`;
  }

  protected sidebarClass(): string {
    return `${SIDEBAR_BASE} ${this.drawerOpen() ? SIDEBAR_OPEN : SIDEBAR_CLOSED}`;
  }

  protected toggleDrawer(): void {
    this.drawerOpen.update((open) => !open);
  }

  protected closeDrawer(): void {
    this.drawerOpen.set(false);
  }

  async signOut(): Promise<void> {
    if (this.signingOut()) {
      return;
    }
    this.signingOut.set(true);
    try {
      await this.auth.signOut();
    } finally {
      this.signingOut.set(false);
    }
  }
}
