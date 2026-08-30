import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { MatCardModule } from '@angular/material/card';
import { TranslocoPipe } from '@jsverse/transloco';

import type { ContentDiffResult, ScalarFieldDiff } from './content-diff.util';

/**
 * Renders a `ContentDiffResult` (already computed by `computeContentDiff`) as a
 * side-by-side live/pending comparison, stacked on small screens (`sm:grid-cols-2`).
 * Purely presentational — no fetching, no diff math — so it is trivial to unit test with
 * hand-built diff fixtures.
 */
@Component({
  selector: 'app-content-diff-view',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatCardModule, TranslocoPipe],
  template: `
    <section class="mb-6">
      <h2 class="mb-2 text-lg font-medium">{{ 'moderation.diff.fieldsHeading' | transloco }}</h2>
      <table class="w-full border-collapse text-sm">
        <thead>
          <tr class="border-b text-left text-gray-600">
            <th class="py-1 pr-4">{{ 'moderation.diff.fieldHeader' | transloco }}</th>
            <th class="py-1 pr-4">{{ 'moderation.diff.live' | transloco }}</th>
            <th class="py-1">{{ 'moderation.diff.pending' | transloco }}</th>
          </tr>
        </thead>
        <tbody>
          @for (row of diff().scalarFields; track row.field) {
            <tr
              class="border-b"
              [class.bg-yellow-50]="row.changed"
              [attr.data-field]="row.field"
              [attr.data-changed]="row.changed"
            >
              <td class="py-1 pr-4 font-medium">
                {{ fieldLabelKey(row) | transloco }}
              </td>
              <td class="py-1 pr-4">{{ row.liveValue ?? '—' }}</td>
              <td class="py-1">{{ row.pendingValue ?? '—' }}</td>
            </tr>
          }
        </tbody>
      </table>
    </section>

    <section>
      <h2 class="mb-2 text-lg font-medium">
        {{ 'moderation.diff.translationsHeading' | transloco }}
      </h2>
      @for (tr of diff().translations; track tr.locale) {
        <mat-card class="mb-3" [attr.data-locale]="tr.locale" [attr.data-status]="tr.status">
          <div class="flex items-center justify-between p-3">
            <span class="font-medium uppercase">{{ tr.locale }}</span>
            <span class="text-xs" [class.font-semibold]="tr.status !== 'unchanged'">
              {{ 'moderation.diff.status.' + tr.status | transloco }}
            </span>
          </div>
          <div class="grid gap-4 p-3 pt-0 sm:grid-cols-2">
            <div>
              <p class="text-xs font-medium text-gray-500">
                {{ 'moderation.diff.live' | transloco }}
              </p>
              @if (tr.live) {
                <p class="text-sm" [class.bg-yellow-50]="tr.titleChanged">{{ tr.live.title }}</p>
                <p class="text-xs text-gray-500" [class.bg-yellow-50]="tr.summaryChanged">
                  {{ tr.live.summary ?? '—' }}
                </p>
                <p
                  class="text-xs"
                  [class.bg-yellow-50]="tr.bodyHtmlChanged"
                  [attr.data-body]="'live'"
                >
                  {{
                    (tr.bodyHtmlChanged
                      ? 'moderation.diff.bodyChanged'
                      : 'moderation.diff.bodyUnchanged'
                    ) | transloco
                  }}
                </p>
              } @else {
                <p class="text-xs italic text-gray-400">
                  {{ 'moderation.diff.notPresent' | transloco }}
                </p>
              }
            </div>
            <div>
              <p class="text-xs font-medium text-gray-500">
                {{ 'moderation.diff.pending' | transloco }}
              </p>
              @if (tr.pending) {
                <p class="text-sm" [class.bg-yellow-50]="tr.titleChanged">{{ tr.pending.title }}</p>
                <p class="text-xs text-gray-500" [class.bg-yellow-50]="tr.summaryChanged">
                  {{ tr.pending.summary ?? '—' }}
                </p>
                <p
                  class="text-xs"
                  [class.bg-yellow-50]="tr.bodyHtmlChanged"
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
                <p class="text-xs italic text-gray-400">
                  {{ 'moderation.diff.notPresent' | transloco }}
                </p>
              }
            </div>
          </div>
        </mat-card>
      }
    </section>
  `,
})
export class ContentDiffViewComponent {
  readonly diff = input.required<ContentDiffResult>();

  fieldLabelKey(row: ScalarFieldDiff): string {
    return `moderation.diff.field.${row.field}`;
  }
}
