import { ChangeDetectionStrategy, Component, input } from '@angular/core';

/**
 * Shared list/dashboard page header — Phase 7.5 owner feedback 2026-09-13 ("move
 * create/add buttons up to the title/subtitle level to save space"). Title + optional
 * subtitle sit on the left, projected `[khActions]` content sits on the right, both
 * vertically centered on the same row. `flex-wrap` lets actions drop under the title on
 * narrow screens instead of overflowing.
 *
 * Every page adopting this replaces its own `<header>`/`<h1>`/subtitle markup with this
 * component and moves its primary action button(s) (or, for pages whose header already
 * held a filter control in that slot, that control) into `[khActions]` — see the pages
 * under `admin/src/app/{dashboard,moderation,taxonomy,badges,teacher-applications,
 * roles}` for call sites. Text classes are copied verbatim from the markup this replaces
 * so no page's rendered header changes visually beyond the button's new position.
 */
@Component({
  selector: 'kh-page-header',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="mb-5 flex flex-wrap items-center justify-between gap-4">
      <div class="flex flex-col gap-1">
        <h1 class="text-[var(--kh-text-xl)] font-semibold tracking-[-0.01em]">{{ title() }}</h1>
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
  readonly title = input.required<string>();
  readonly subtitle = input<string>();
}
