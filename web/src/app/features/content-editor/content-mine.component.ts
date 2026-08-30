import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';

import { ContentAuthoringApiService } from '../../api/content-authoring-api.service';
import type { ContentAuthoringItem } from '../../api/content-authoring.schemas';
import { knowhubApiErrorCode } from '../../api/knowhub-api-error';

@Component({
  selector: 'app-content-mine',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, TranslocoPipe],
  template: `
    <header class="mb-8 flex flex-wrap items-center justify-between gap-3">
      <div>
        <h1 class="text-3xl font-semibold">{{ 'contentEditor.mineTitle' | transloco }}</h1>
        <p class="text-slate-600">{{ 'contentEditor.mineSubtitle' | transloco }}</p>
      </div>
      <a
        routerLink="/author/content/new"
        class="rounded bg-slate-900 px-4 py-2 text-sm text-white hover:bg-slate-800"
      >
        {{ 'contentEditor.newDraft' | transloco }}
      </a>
    </header>

    @if (loading()) {
      <p class="text-slate-600">{{ 'content.loading' | transloco }}</p>
    } @else if (errorKey()) {
      <p class="rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900">
        {{ errorKey()! | transloco }}
      </p>
    } @else if (items().length === 0) {
      <p class="text-slate-600">{{ 'contentEditor.mineEmpty' | transloco }}</p>
    } @else {
      <ul class="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white">
        @for (row of items(); track row.id) {
          <li class="flex flex-wrap items-center justify-between gap-3 px-4 py-4">
            <div>
              <p class="font-medium text-slate-900">{{ primaryTitle(row) }}</p>
              <p class="text-xs text-slate-500">
                {{ 'contentEditor.status.' + row.status | transloco }} · {{ row.type }}
              </p>
            </div>
            @if (row.status === 'draft' || row.status === 'rejected') {
              <a
                [routerLink]="['/author/content', row.id, 'edit']"
                class="text-sm font-medium text-slate-900 hover:underline"
              >
                {{ 'contentEditor.editLink' | transloco }}
              </a>
            }
          </li>
        }
      </ul>
    }
  `,
})
export class ContentMineComponent {
  private readonly api = inject(ContentAuthoringApiService);

  readonly items = signal<ContentAuthoringItem[]>([]);
  readonly loading = signal(true);
  readonly errorKey = signal<string | null>(null);

  constructor() {
    firstValueFrom(this.api.listMine({ limit: 50 }))
      .then((page) => {
        this.items.set(page.data);
      })
      .catch((error: unknown) => {
        this.errorKey.set(`errors.${knowhubApiErrorCode(error)}`);
      })
      .finally(() => {
        this.loading.set(false);
      });
  }

  primaryTitle(row: ContentAuthoringItem): string {
    const original = row.translations.find((tr) => tr.locale === row.originalLocale);
    return original?.title ?? row.translations[0]?.title ?? row.id;
  }
}
