import { ChangeDetectionStrategy, Component, input } from '@angular/core';

/**
 * Shared list/dashboard page header — Phase 7.5 owner feedback 2026-09-13 ("move
 * create/add buttons up to the title/subtitle level to save space"). Heading + optional
 * subtitle sit on the left, projected `[khActions]` content sits on the right, both
 * vertically centered on the same row. `flex-wrap` lets actions drop under the heading on
 * narrow screens instead of overflowing.
 *
 * Adopted on 7 pages — `admin/src/app/dashboard/platform-dashboard.component.ts`,
 * `admin/src/app/moderation/moderation-queue.component.ts`,
 * `admin/src/app/reports/reports-list.component.ts`,
 * `admin/src/app/teacher-applications/teacher-applications-list.component.ts`,
 * `admin/src/app/taxonomy/categories-admin.component.ts`,
 * `admin/src/app/taxonomy/tags-admin.component.ts` and
 * `admin/src/app/badges/badges-list.component.ts` — each replacing its own
 * `<header>`/`<h1>`/subtitle markup and moving its primary action button(s) (or, for pages
 * whose header already held a filter control in that slot, that control) into
 * `[khActions]`. This is NOT a purely visual no-op: standardizing on one component also
 * standardized the header's own spacing and alignment, so the dashboard's `mb-6` became
 * `mb-5` and three pages' `items-end` became `items-center`, matching the other adopted
 * pages exactly.
 *
 * The input is named `heading`, not `title` — `title` collides with the global HTML
 * `[title]` attribute and silently added a native tooltip on every static usage.
 */
@Component({
  selector: 'kh-page-header',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    <header class="mb-5 flex flex-wrap items-center justify-between gap-4">
      <div class="flex flex-col gap-1">
        <h1 class="text-[var(--kh-text-xl)] font-semibold tracking-[-0.01em]">
          {{ heading() }}
        </h1>
        @if (subtitle()) {
          <p class="text-[var(--kh-text-sm)] text-[var(--kh-color-text-2)]">{{ subtitle() }}</p>
        }
      </div>
      <div class="flex flex-wrap items-center gap-3">
        <ng-content select="[khActions]"></ng-content>
      </div>
    </header>
  `,
})
export class PageHeaderComponent {
  readonly heading = input.required<string>();
  readonly subtitle = input<string>();
}
