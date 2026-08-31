import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import type { AdminCategoryTranslations } from '@knowhub/contracts';

/**
 * Client-built tree node over `GET /admin/categories`'s flat `AdminCategoryRow[]`
 * (`TaxonomyApiService.getAdminCategories`, `CategoriesAdminComponent`'s own
 * `buildCategoryTree`) — carries the row's full `translations` map (only the locales
 * with a real DB row, never a fallback-borrowed one, `TaxonomyApiService`'s header
 * comment) rather than one resolved `name`, plus a precomputed `displayName` for this
 * tree's OWN display locale so this component never needs to know which locale that is.
 */
export interface AdminCategoryNode {
  id: string;
  parentId: string | null;
  slug: string;
  depth: number;
  sortOrder: number;
  icon: string | null;
  isActive: boolean;
  translations: AdminCategoryTranslations;
  displayName: string;
  children: AdminCategoryNode[];
}

/** Emitted by the "edit" action — carries the node's own `parentId` (already on
 * `AdminCategoryRow`, unlike the old public `CategoryTreeNode` shape) alongside the node
 * itself, for symmetry with the "add subcategory" action's `addChild` id. */
export type CategoryEditEvent = { node: AdminCategoryNode; parentId: string | null };

const ACTION_LINK_CLASS =
  'cursor-pointer text-[var(--kh-text-sm)] font-medium text-[var(--kh-color-accent)] hover:text-[var(--kh-color-accent-hover)]';

/**
 * One row of the admin category tree, recursing into `node().children` the same way
 * `web`'s `CategoryTreeNodeComponent` (`web/src/app/features/categories`) recurses over
 * the public tree — a standalone component importing itself is how Angular expresses
 * recursive templates without `ngTemplateOutlet`.
 *
 * `GET /admin/categories` includes inactive categories (unlike the public, active-only
 * `GET /categories` this screen used to list from) — an inactive node is marked inline
 * rather than hidden, since a moderator managing the catalogue needs to see it to
 * reactivate it. `depth` gates "add subcategory" client-side as a UX courtesy only
 * (`MAX_CATEGORY_DEPTH = 2` on the backend, `taxonomy-rules.ts`) — the server remains the
 * sole enforcer.
 *
 * Restyled to the design system (Phase 7.5 C5, `docs/06-ROADMAP.md`) — a tinted "Inactive"
 * chip (same architecture as every other status chip in this app) and plain text-link
 * actions instead of Material buttons. Angular Material is dropped, same posture as every
 * other C2–C4 restyle. Emitted events are unchanged — this is a pure restyle.
 */
@Component({
  selector: 'app-category-tree-node-admin',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, CategoryTreeNodeAdminComponent],
  template: `
    <li class="flex flex-col gap-1" [attr.data-category-id]="node().id">
      <div class="flex flex-wrap items-center gap-2 py-1">
        <span class="text-[var(--kh-text-base)] font-medium">{{ node().displayName }}</span>
        <span class="text-[var(--kh-text-xs)] text-[var(--kh-color-text-3)]"
          >({{ node().slug }})</span
        >
        @if (!node().isActive) {
          <span
            class="inline-flex w-fit items-center rounded-[var(--kh-radius-chip)] border border-[var(--kh-status-draft-border)] bg-[var(--kh-status-draft-bg)] px-2 py-[2px] text-[var(--kh-text-xs)] font-medium text-[var(--kh-status-draft-text)]"
          >
            {{ 'taxonomyAdmin.categories.inactiveBadge' | transloco }}
          </span>
        }
        <button
          type="button"
          [class]="ACTION_LINK_CLASS"
          (click)="edit.emit({ node: node(), parentId: parentId() })"
        >
          {{ 'taxonomyAdmin.categories.edit' | transloco }}
        </button>
        @if (node().depth < 2) {
          <button type="button" [class]="ACTION_LINK_CLASS" (click)="addChild.emit(node().id)">
            {{ 'taxonomyAdmin.categories.addChild' | transloco }}
          </button>
        }
      </div>
      @if (node().children.length > 0) {
        <ul class="ml-4 flex flex-col gap-2 border-l border-[var(--kh-color-border)] pl-4">
          @for (child of node().children; track child.id) {
            <app-category-tree-node-admin
              [node]="child"
              [parentId]="node().id"
              (edit)="edit.emit($event)"
              (addChild)="addChild.emit($event)"
            />
          }
        </ul>
      }
    </li>
  `,
})
export class CategoryTreeNodeAdminComponent {
  protected readonly ACTION_LINK_CLASS = ACTION_LINK_CLASS;

  readonly node = input.required<AdminCategoryNode>();
  readonly parentId = input<string | null>(null);
  readonly edit = output<CategoryEditEvent>();
  readonly addChild = output<string>();
}
