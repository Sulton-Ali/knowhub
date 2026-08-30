import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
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
 */
@Component({
  selector: 'app-category-tree-node-admin',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatButtonModule, TranslocoPipe, CategoryTreeNodeAdminComponent],
  template: `
    <li class="space-y-1" [attr.data-category-id]="node().id">
      <div class="flex flex-wrap items-center gap-2">
        <span class="font-medium">{{ node().displayName }}</span>
        <span class="text-xs text-gray-500">({{ node().slug }})</span>
        @if (!node().isActive) {
          <span class="text-xs font-medium text-amber-700">{{
            'taxonomyAdmin.categories.inactiveBadge' | transloco
          }}</span>
        }
        <button
          mat-button
          type="button"
          (click)="edit.emit({ node: node(), parentId: parentId() })"
        >
          {{ 'taxonomyAdmin.categories.edit' | transloco }}
        </button>
        @if (node().depth < 2) {
          <button mat-button type="button" (click)="addChild.emit(node().id)">
            {{ 'taxonomyAdmin.categories.addChild' | transloco }}
          </button>
        }
      </div>
      @if (node().children.length > 0) {
        <ul class="ml-4 space-y-2 border-l border-gray-200 pl-4">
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
  readonly node = input.required<AdminCategoryNode>();
  readonly parentId = input<string | null>(null);
  readonly edit = output<CategoryEditEvent>();
  readonly addChild = output<string>();
}
