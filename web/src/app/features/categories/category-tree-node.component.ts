import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import type { CategoryTreeNode } from '@knowhub/contracts';
import { type I18nLocale } from '@knowhub/i18n';

@Component({
  selector: 'app-category-tree-node',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, TranslocoPipe, CategoryTreeNodeComponent],
  template: `
    <li class="space-y-2">
      <div class="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span class="text-base font-medium text-slate-900">{{ node().name }}</span>
        @if (node().description) {
          <span class="text-sm text-slate-600">{{ node().description }}</span>
        }
        <span class="flex flex-wrap gap-2 text-sm">
          <a
            [routerLink]="['/library']"
            [queryParams]="linkParams()"
            class="font-medium text-slate-700 underline decoration-slate-300 underline-offset-2 hover:decoration-slate-600"
          >
            {{ 'categories.browseLibrary' | transloco }}
          </a>
          <a
            [routerLink]="['/search']"
            [queryParams]="linkParams()"
            class="font-medium text-slate-700 underline decoration-slate-300 underline-offset-2 hover:decoration-slate-600"
          >
            {{ 'categories.searchInCategory' | transloco }}
          </a>
        </span>
      </div>
      @if (node().children.length > 0) {
        <ul class="ml-4 space-y-3 border-l border-slate-200 pl-4">
          @for (child of node().children; track child.id) {
            @if (child.isActive) {
              <app-category-tree-node [node]="child" />
            }
          }
        </ul>
      }
    </li>
  `,
})
export class CategoryTreeNodeComponent {
  private readonly transloco = inject(TranslocoService);

  readonly node = input.required<CategoryTreeNode>();

  linkParams(): { categoryId: string; lang: I18nLocale } {
    return {
      categoryId: this.node().id,
      lang: this.transloco.getActiveLang() as I18nLocale,
    };
  }
}
