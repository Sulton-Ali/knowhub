import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import type { ModerationDetailItem } from '@knowhub/contracts';

/**
 * Renders `GET /moderation/{targetType}/{id}`'s full, type-appropriate detail (Phase 7
 * T4c) — the real content a moderator did not have before this task: `ModerationDetailComponent`
 * used to show only the five fields the queue row itself carries.
 *
 * Purely presentational — `computed()` narrows the discriminated union by `targetType`
 * once, into four typed getters, so the template never needs its own narrowing. Kept
 * deliberately minimal per task scope: scalar fields and per-locale title/summary text,
 * no rich-text body rendering (`bodyJson` is ProseMirror JSON, not HTML — rendering it
 * client-side would be a new ADR-005 rendering path, out of this task's scope; the diff
 * view already covers the one case, published-edit content, where a rendered `bodyHtml`
 * is available to show).
 *
 * Restyled to Phase 7.5's design tokens (`tokens.css`) as a card in the detail page's left
 * column (Phase 7.5 C2) — no mockup section covers this sub-view specifically (the
 * mockups' diff card only shows a `content` edit), so it takes the same card/type-scale
 * tokens as everything around it rather than inventing new layout.
 */
@Component({
  selector: 'app-moderation-detail-view',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DatePipe, TranslocoPipe],
  template: `
    <div
      class="rounded-[var(--kh-radius-card)] border border-[var(--kh-color-border)] bg-[var(--kh-color-surface)] p-5 shadow-[var(--kh-shadow-sm)]"
    >
      @if (contentItem(); as c) {
        <h2 class="mb-3 text-[16px] font-semibold">
          {{ 'moderation.detailView.content.heading' | transloco }}
        </h2>
        <dl class="mb-4 grid grid-cols-2 gap-2 text-[13px] sm:grid-cols-3">
          <dt class="text-[var(--kh-color-text-3)]">
            {{ 'moderation.detailView.statusLabel' | transloco }}
          </dt>
          <dd>{{ 'moderation.detailView.status.' + c.status | transloco }}</dd>
          <dt class="text-[var(--kh-color-text-3)]">
            {{ 'moderation.detailView.content.type' | transloco }}
          </dt>
          <dd>{{ c.type }}</dd>
          <dt class="text-[var(--kh-color-text-3)]">
            {{ 'moderation.detailView.content.accessLevel' | transloco }}
          </dt>
          <dd>{{ c.accessLevel }}</dd>
          <dt class="text-[var(--kh-color-text-3)]">
            {{ 'moderation.detailView.content.gallery' | transloco }}
          </dt>
          <dd>{{ c.gallery.length }}</dd>
        </dl>
        <h3 class="mb-2 text-[13px] font-medium text-[var(--kh-color-text-2)]">
          {{ 'moderation.detailView.content.translations' | transloco }}
        </h3>
        @for (tr of c.translations; track tr.locale) {
          <div class="mb-3 border-l-2 border-[var(--kh-color-border)] pl-3 last:mb-0">
            <p class="text-[12px] font-medium text-[var(--kh-color-text-3)] uppercase">
              {{ tr.locale }}
            </p>
            <p class="text-[14px] font-medium">{{ tr.title }}</p>
            <p class="text-[12px] text-[var(--kh-color-text-2)]">
              {{ tr.summary ?? ('moderation.detailView.content.noSummary' | transloco) }}
            </p>
          </div>
        }
        @if (c.latestReview; as review) {
          <p class="mt-2 text-[12px] text-[var(--kh-color-text-2)]">
            {{ 'moderation.detailView.content.latestReview' | transloco }}:
            {{ 'moderation.detail.success.' + review.decision | transloco }}
            @if (review.reason) {
              — {{ review.reason }}
            }
          </p>
        }
      }

      @if (testItem(); as t) {
        <h2 class="mb-3 text-[16px] font-semibold">
          {{ 'moderation.detailView.test.heading' | transloco }}
        </h2>
        <dl class="mb-4 grid grid-cols-2 gap-2 text-[13px] sm:grid-cols-3">
          <dt class="text-[var(--kh-color-text-3)]">
            {{ 'moderation.detailView.statusLabel' | transloco }}
          </dt>
          <dd>{{ 'moderation.detailView.status.' + t.status | transloco }}</dd>
          <dt class="text-[var(--kh-color-text-3)]">
            {{ 'moderation.detailView.test.questionCount' | transloco }}
          </dt>
          <dd>{{ t.questionCount }}</dd>
          <dt class="text-[var(--kh-color-text-3)]">
            {{ 'moderation.detailView.test.passScorePercent' | transloco }}
          </dt>
          <dd>{{ t.passScorePercent }}</dd>
          <dt class="text-[var(--kh-color-text-3)]">
            {{ 'moderation.detailView.test.timeLimitSeconds' | transloco }}
          </dt>
          <dd>{{ t.timeLimitSeconds ?? '—' }}</dd>
          <dt class="text-[var(--kh-color-text-3)]">
            {{ 'moderation.detailView.test.revealAnswers' | transloco }}
          </dt>
          <dd>{{ t.revealAnswers }}</dd>
          <dt class="text-[var(--kh-color-text-3)]">
            {{ 'moderation.detailView.test.poolCount' | transloco }}
          </dt>
          <dd>{{ t.pool.length }}</dd>
        </dl>
        <h3 class="mb-2 text-[13px] font-medium text-[var(--kh-color-text-2)]">
          {{ 'moderation.detailView.test.translations' | transloco }}
        </h3>
        @for (tr of t.translations; track tr.locale) {
          <div class="mb-3 border-l-2 border-[var(--kh-color-border)] pl-3 last:mb-0">
            <p class="text-[12px] font-medium text-[var(--kh-color-text-3)] uppercase">
              {{ tr.locale }}
            </p>
            <p class="text-[14px] font-medium">{{ tr.title }}</p>
            <p class="text-[12px] text-[var(--kh-color-text-2)]">{{ tr.description ?? '—' }}</p>
          </div>
        }
      }

      @if (libraryItem(); as l) {
        <h2 class="mb-3 text-[16px] font-semibold">
          {{ 'moderation.detailView.libraryItem.heading' | transloco }}
        </h2>
        <p class="mb-1 text-[14px] font-medium">{{ l.title }}</p>
        <p class="mb-3 text-[13px] text-[var(--kh-color-text-2)]">{{ l.description }}</p>
        <dl class="grid grid-cols-2 gap-2 text-[13px] sm:grid-cols-3">
          <dt class="text-[var(--kh-color-text-3)]">
            {{ 'moderation.detailView.statusLabel' | transloco }}
          </dt>
          <dd>{{ 'moderation.detailView.status.' + l.status | transloco }}</dd>
          <dt class="text-[var(--kh-color-text-3)]">
            {{ 'moderation.detailView.libraryItem.itemType' | transloco }}
          </dt>
          <dd>{{ l.itemType }}</dd>
          <dt class="text-[var(--kh-color-text-3)]">
            {{ 'moderation.detailView.libraryItem.url' | transloco }}
          </dt>
          <dd class="min-w-0 truncate">
            <a
              [href]="l.url"
              target="_blank"
              rel="noopener"
              class="text-[var(--kh-color-accent)] hover:text-[var(--kh-color-accent-hover)] hover:underline"
              >{{ l.url }}</a
            >
          </dd>
          <dt class="text-[var(--kh-color-text-3)]">
            {{ 'moderation.detailView.libraryItem.sourceName' | transloco }}
          </dt>
          <dd>{{ l.sourceName ?? '—' }}</dd>
          <dt class="text-[var(--kh-color-text-3)]">
            {{ 'moderation.detailView.libraryItem.authorName' | transloco }}
          </dt>
          <dd>{{ l.authorName ?? '—' }}</dd>
          <dt class="text-[var(--kh-color-text-3)]">
            {{ 'moderation.detailView.libraryItem.publishedYear' | transloco }}
          </dt>
          <dd>{{ l.publishedYear ?? '—' }}</dd>
          <dt class="text-[var(--kh-color-text-3)]">
            {{ 'moderation.detailView.libraryItem.isReachable' | transloco }}
          </dt>
          <dd>{{ l.isReachable === null ? '—' : l.isReachable }}</dd>
          <dt class="text-[var(--kh-color-text-3)]">
            {{ 'moderation.detailView.libraryItem.lastCheckedAt' | transloco }}
          </dt>
          <dd>{{ l.lastCheckedAt ? (l.lastCheckedAt | date: 'medium') : '—' }}</dd>
        </dl>
      }

      @if (pathItem(); as p) {
        <h2 class="mb-3 text-[16px] font-semibold">
          {{ 'moderation.detailView.path.heading' | transloco }}
        </h2>
        <dl class="mb-3 grid grid-cols-2 gap-2 text-[13px] sm:grid-cols-3">
          <dt class="text-[var(--kh-color-text-3)]">
            {{ 'moderation.detailView.statusLabel' | transloco }}
          </dt>
          <dd>{{ 'moderation.detailView.status.' + p.status | transloco }}</dd>
        </dl>
        <p class="mb-1 text-[14px] font-medium">{{ p.title }}</p>
        <p class="mb-3 text-[13px] text-[var(--kh-color-text-2)]">
          {{ p.description ?? ('moderation.detailView.content.noSummary' | transloco) }}
        </p>
        <h3 class="mb-2 text-[13px] font-medium text-[var(--kh-color-text-2)]">
          {{ 'moderation.detailView.path.items' | transloco }}
        </h3>
        @if (p.items.length === 0) {
          <p class="text-[12px] text-[var(--kh-color-text-3)] italic">
            {{ 'moderation.detailView.path.noItems' | transloco }}
          </p>
        } @else {
          <ol class="list-decimal pl-5 text-[13px]">
            @for (item of p.items; track item.id) {
              <li>
                {{ item.title }} ({{ 'moderation.targetType.' + item.itemType | transloco }}) —
                {{
                  (item.isRequired
                    ? 'moderation.detailView.path.itemRequired'
                    : 'moderation.detailView.path.itemOptional'
                  ) | transloco
                }}
              </li>
            }
          </ol>
        }
      }
    </div>
  `,
})
export class ModerationDetailViewComponent {
  readonly detail = input.required<ModerationDetailItem>();

  readonly contentItem = computed(() => {
    const value = this.detail();
    return value.targetType === 'content' ? value.item : null;
  });

  readonly testItem = computed(() => {
    const value = this.detail();
    return value.targetType === 'test' ? value.item : null;
  });

  readonly libraryItem = computed(() => {
    const value = this.detail();
    return value.targetType === 'library_item' ? value.item : null;
  });

  readonly pathItem = computed(() => {
    const value = this.detail();
    return value.targetType === 'path' ? value.item : null;
  });
}
