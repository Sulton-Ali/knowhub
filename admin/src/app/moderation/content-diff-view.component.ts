import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';

import type { ContentDiffResult, ScalarFieldDiff } from './content-diff.util';

/** Tint for a changed value cell — reuses the `in_review` status token, the same amber
 * `AdminModerationDetail.dc.html` uses for "pending, changed" content. */
const CHANGED_CLASS =
  'rounded-[6px] bg-[var(--kh-status-in-review-bg)] px-[6px] py-[2px] -mx-[6px]';

/**
 * Renders a `ContentDiffResult` (already computed by `computeContentDiff`) as a
 * side-by-side live/pending comparison, stacked on small screens (`sm:grid-cols-2`).
 * Purely presentational — no fetching, no diff math — so it is trivial to unit test with
 * hand-built diff fixtures.
 *
 * Restyled to `AdminModerationDetail.dc.html`'s diff card (Phase 7.5 C2). The mockup also
 * shows a "Side by side / Pending only" view-mode toggle — this component has no second
 * view mode to switch to (`computeContentDiff` only ever produces one shape), and adding
 * one would be new behavior, not a restyle, so it is left out here (task scope: restyle
 * what exists).
 */
@Component({
  selector: 'app-content-diff-view',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe],
  template: `
    <div class="flex flex-col gap-3">
      <div
        class="overflow-hidden rounded-[var(--kh-radius-card)] border border-[var(--kh-color-border)] bg-[var(--kh-color-surface)] shadow-[var(--kh-shadow-sm)]"
      >
        <div
          class="border-b border-[var(--kh-color-border)] px-5 py-[14px] text-[14px] font-semibold"
        >
          {{ 'moderation.diff.cardHeading' | transloco }}
        </div>

        <div class="overflow-x-auto" data-table-scroll>
          <table class="w-full min-w-[480px] border-collapse text-[14px]">
            <thead>
              <tr
                class="border-b border-[var(--kh-color-subtle)] text-left text-[12px] font-medium tracking-[0.04em] text-[var(--kh-color-text-2)] uppercase"
              >
                <th class="px-5 py-[10px] font-medium">
                  {{ 'moderation.diff.fieldHeader' | transloco }}
                </th>
                <th class="px-5 py-[10px] font-medium">
                  {{ 'moderation.diff.live' | transloco }}
                </th>
                <th class="px-5 py-[10px] font-medium">
                  {{ 'moderation.diff.pending' | transloco }}
                </th>
              </tr>
            </thead>
            <tbody>
              @for (row of diff().scalarFields; track row.field) {
                <tr
                  class="border-b border-[var(--kh-color-subtle)]"
                  [attr.data-field]="row.field"
                  [attr.data-changed]="row.changed"
                >
                  <td class="px-5 py-2 font-medium">{{ fieldLabelKey(row) | transloco }}</td>
                  <td class="px-5 py-2 text-[var(--kh-color-text-2)]">
                    {{ row.liveValue ?? '—' }}
                  </td>
                  <td class="px-5 py-2">
                    <span [class]="row.changed ? CHANGED_CLASS : ''">{{
                      row.pendingValue ?? '—'
                    }}</span>
                  </td>
                </tr>
              }
            </tbody>
          </table>
        </div>

        <div class="border-t border-[var(--kh-color-border)] px-5 py-4">
          <h3 class="mb-3 text-[13px] font-medium text-[var(--kh-color-text-2)]">
            {{ 'moderation.diff.translationsHeading' | transloco }}
          </h3>
          @for (tr of diff().translations; track tr.locale) {
            <div
              class="mb-3 overflow-hidden rounded-[var(--kh-radius-control)] border border-[var(--kh-color-border)] last:mb-0"
              [attr.data-locale]="tr.locale"
              [attr.data-status]="tr.status"
            >
              <div class="flex items-center justify-between bg-[var(--kh-color-page)] px-3 py-2">
                <span class="text-[13px] font-medium uppercase">{{ tr.locale }}</span>
                <span class="text-[12px]" [class.font-semibold]="tr.status !== 'unchanged'">
                  {{ 'moderation.diff.status.' + tr.status | transloco }}
                </span>
              </div>
              <div class="grid gap-4 p-3 sm:grid-cols-2">
                <div class="flex flex-col gap-1">
                  <p class="text-[12px] font-medium text-[var(--kh-color-text-3)]">
                    {{ 'moderation.diff.live' | transloco }}
                  </p>
                  @if (tr.live) {
                    <p class="text-[14px]" [class]="tr.titleChanged ? CHANGED_CLASS : ''">
                      {{ tr.live.title }}
                    </p>
                    <p
                      class="text-[13px] text-[var(--kh-color-text-2)]"
                      [class]="tr.summaryChanged ? CHANGED_CLASS : ''"
                    >
                      {{ tr.live.summary ?? '—' }}
                    </p>
                    <p class="text-[12px] text-[var(--kh-color-text-2)]" [attr.data-body]="'live'">
                      {{
                        (tr.bodyHtmlChanged
                          ? 'moderation.diff.bodyChanged'
                          : 'moderation.diff.bodyUnchanged'
                        ) | transloco
                      }}
                    </p>
                  } @else {
                    <p class="text-[12px] text-[var(--kh-color-text-3)] italic">
                      {{ 'moderation.diff.notPresent' | transloco }}
                    </p>
                  }
                </div>
                <div class="flex flex-col gap-1">
                  <p class="text-[12px] font-medium text-[var(--kh-color-text-3)]">
                    {{ 'moderation.diff.pending' | transloco }}
                  </p>
                  @if (tr.pending) {
                    <p class="text-[14px]" [class]="tr.titleChanged ? CHANGED_CLASS : ''">
                      {{ tr.pending.title }}
                    </p>
                    <p
                      class="text-[13px] text-[var(--kh-color-text-2)]"
                      [class]="tr.summaryChanged ? CHANGED_CLASS : ''"
                    >
                      {{ tr.pending.summary ?? '—' }}
                    </p>
                    <p
                      class="text-[12px] text-[var(--kh-color-text-2)]"
                      [attr.data-body]="'pending'"
                    >
                      {{
                        (tr.bodyHtmlChanged
                          ? 'moderation.diff.bodyChanged'
                          : 'moderation.diff.bodyUnchanged'
                        ) | transloco
                      }}
                    </p>
                  } @else {
                    <p class="text-[12px] text-[var(--kh-color-text-3)] italic">
                      {{ 'moderation.diff.notPresent' | transloco }}
                    </p>
                  }
                </div>
              </div>
            </div>
          }
        </div>
      </div>
      <p class="text-[12px] text-[var(--kh-color-text-3)]">
        {{ 'moderation.diff.tintedNote' | transloco }}
      </p>
    </div>
  `,
})
export class ContentDiffViewComponent {
  readonly diff = input.required<ContentDiffResult>();

  protected readonly CHANGED_CLASS = CHANGED_CLASS;

  fieldLabelKey(row: ScalarFieldDiff): string {
    return `moderation.diff.field.${row.field}`;
  }
}
