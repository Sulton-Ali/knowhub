import { ChangeDetectionStrategy, Component } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';

import { LanguageSwitcherComponent } from '../shell/language-switcher.component';

/** Full-viewport background: a soft accent-colour glow plus a faint dot-grid, both
 * `background-image` gradients — no images, no external assets (Phase 7.5 F1 brief,
 * `docs/06-ROADMAP.md`). Kept as one `style` string (house pattern for a one-off
 * multi-value CSS property — see `style="font-family: ..."` in `BadgesListComponent`,
 * `../badges/badges-list.component.ts`) rather than a Tailwind arbitrary-value class,
 * since `background-image` here takes three comma-separated gradient values at once. */
const PAGE_BACKGROUND_STYLE =
  'background-color: var(--kh-color-page); ' +
  'background-image: ' +
  'radial-gradient(600px circle at 12% -10%, rgba(79, 70, 229, 0.16), transparent 60%), ' +
  'radial-gradient(500px circle at 108% 105%, rgba(79, 70, 229, 0.12), transparent 60%), ' +
  'radial-gradient(rgba(16, 24, 40, 0.08) 1px, transparent 1px); ' +
  'background-size: auto, auto, 22px 22px; ' +
  'background-repeat: no-repeat, no-repeat, repeat;';

/**
 * Shared page shell for every `auth/*` route (Phase 7.5 F1, `docs/06-ROADMAP.md`) —
 * full-viewport background pattern, a centred `max-w-[400px]` card and the KnowHub/Admin
 * wordmark, replacing the bare `mat-card` each auth page rendered directly before this.
 * Projects the page's own heading/form/status content as-is; auth logic, validation and
 * API calls are untouched (pure restyle, same posture as the C2–C5 admin restyles).
 *
 * The language switcher lives here (not duplicated per page) since it applies to every
 * auth screen alike — same component `AdminShellComponent` (`../shell`) already uses for
 * a signed-in session, just placed in the signed-out shell instead.
 */
@Component({
  selector: 'app-auth-shell',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, LanguageSwitcherComponent],
  template: `
    <div
      class="flex min-h-screen items-center justify-center px-4 py-10"
      [style]="pageBackgroundStyle"
    >
      <div
        class="w-full max-w-[400px] rounded-[var(--kh-radius-card)] border border-[var(--kh-color-border)] bg-[var(--kh-color-surface)] p-6 shadow-[var(--kh-shadow-sm)]"
      >
        <div class="mb-6 flex items-center justify-center gap-2">
          <div
            class="flex h-8 w-8 items-center justify-center rounded-[8px] bg-[var(--kh-color-accent)]"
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
          <div class="text-[17px] font-semibold tracking-[-0.01em] text-[var(--kh-color-ink)]">
            {{ 'common.appName' | transloco }}
            <span
              class="ml-1 rounded-[var(--kh-radius-chip)] bg-[var(--kh-color-accent-subtle)] px-2 py-[2px] text-[11px] font-medium text-[var(--kh-color-accent)]"
            >
              {{ 'adminShell.brandSuffix' | transloco }}
            </span>
          </div>
        </div>

        <ng-content />

        <div class="mt-6 flex justify-center">
          <app-language-switcher />
        </div>
      </div>
    </div>
  `,
})
export class AuthShellComponent {
  protected readonly pageBackgroundStyle = PAGE_BACKGROUND_STYLE;
}
