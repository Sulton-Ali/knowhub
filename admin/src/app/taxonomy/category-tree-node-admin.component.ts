import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { TranslocoPipe } from '@jsverse/transloco';
import type { CategoryTreeNode } from '@knowhub/contracts';

/** Emitted by the "edit" action — `CategoryTreeNode` carries no `parentId` of its own
 * (the tree's nesting IS the parent relationship), so it is threaded down through
 * `parentId` inputs and carried alongside the node on the way back up. */
export type CategoryEditEvent = { node: CategoryTreeNode; parentId: string | null };

/**
 * One row of the admin category tree, recursing into `node().children` the same way
 * `web`'s `CategoryTreeNodeComponent` (`web/src/app/features/categories`) recurses over
 * the public tree — a standalone component importing itself is how Angular expresses
 * recursive templates without `ngTemplateOutlet`.
 *
 * `GET /categories` (the only list path this screen has, see `TaxonomyApiService`'s
 * header comment) returns active categories only, so every node rendered here is active;
 * there is nothing to grey out. `depth` gates "add subcategory" client-side as a UX
 * courtesy only (`MAX_CATEGORY_DEPTH = 2` on the backend, `taxonomy-rules.ts`) — the
 * server remains the sole enforcer.
 */
@Component({
  selector: 'app-category-tree-node-admin',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatButtonModule, TranslocoPipe, CategoryTreeNodeAdminComponent],
  template: `
    <li class="space-y-1" [attr.data-category-id]="node().id">
      <div class="flex flex-wrap items-center gap-2">
        <span class="font-medium">{{ node().name }}</span>
        <span class="text-xs text-gray-500">({{ node().slug }})</span>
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
  readonly node = input.required<CategoryTreeNode>();
  readonly parentId = input<string | null>(null);
  readonly edit = output<CategoryEditEvent>();
  readonly addChild = output<string>();
}
