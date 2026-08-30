import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router } from '@angular/router';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { createPathRequestSchema } from '@knowhub/contracts';
import { type I18nLocale } from '@knowhub/i18n';
import { firstValueFrom } from 'rxjs';

import { PathsAuthoringApiService } from '../../api/paths-authoring-api.service';
import { TaxonomyApiService } from '../../api/taxonomy-api.service';
import { knowhubApiErrorCode } from '../../api/knowhub-api-error';
import { writePathBuilderCache } from './path-builder-cache';

/**
 * `/author/paths/new` — `docs/05-API.md` § Learning paths, `POST /paths`. One
 * translation at create time, in the caller's active UI locale (`patchPathTranslationSchema`
 * lets more locales be added later from the edit view) — the same minimal create-then-edit
 * shape `ContentEditorNewComponent`/`AssessmentTestEditorComponent`'s create form use,
 * neither of which collects every field up front either.
 *
 * `accessLevel` is left at the contract's own default (`public`) with no picker — matches
 * `AssessmentTestEditorComponent#createTest`'s identical omission (it hardcodes
 * `accessLevel: 'registered'` with no UI control), not a gap this task invented.
 */
@Component({
  selector: 'app-path-builder-new',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ReactiveFormsModule, TranslocoPipe],
  template: `
    <header class="mb-6">
      <h1 class="text-2xl font-semibold">{{ 'pathBuilder.newTitle' | transloco }}</h1>
      <p class="mt-2 max-w-xl text-sm text-amber-800" data-testid="path-builder-create-note">
        {{ 'pathBuilder.createNote' | transloco }}
      </p>
    </header>

    @if (errorKey()) {
      <p
        class="mb-4 rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900"
        data-testid="path-builder-new-error"
      >
        {{ errorKey()! | transloco }}
      </p>
    }

    <form class="max-w-lg space-y-4" [formGroup]="form" (ngSubmit)="createDraft()">
      <label class="block space-y-1">
        <span class="text-sm font-medium">{{ 'pathBuilder.fields.title' | transloco }}</span>
        <input
          type="text"
          class="w-full rounded border border-slate-300 px-3 py-2"
          formControlName="title"
          data-testid="path-builder-new-title"
        />
      </label>
      <label class="block space-y-1">
        <span class="text-sm font-medium">{{ 'pathBuilder.category' | transloco }}</span>
        <select
          class="w-full rounded border border-slate-300 px-3 py-2"
          formControlName="categoryId"
          data-testid="path-builder-new-category"
        >
          @for (cat of categories(); track cat.id) {
            <option [value]="cat.id">{{ cat.name }}</option>
          }
        </select>
      </label>
      <button
        type="submit"
        class="rounded bg-slate-900 px-4 py-2 text-sm text-white disabled:opacity-50"
        [disabled]="form.invalid || creating()"
        data-testid="path-builder-new-submit"
      >
        {{ 'pathBuilder.createPath' | transloco }}
      </button>
    </form>
  `,
})
export class PathBuilderNewComponent {
  private readonly router = inject(Router);
  private readonly api = inject(PathsAuthoringApiService);
  private readonly taxonomy = inject(TaxonomyApiService);
  private readonly transloco = inject(TranslocoService);

  readonly categories = signal<{ id: string; name: string }[]>([]);
  readonly creating = signal(false);
  readonly errorKey = signal<string | null>(null);

  readonly form = new FormGroup({
    title: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
    categoryId: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
  });

  constructor() {
    void this.bootstrap();
  }

  private async bootstrap(): Promise<void> {
    const locale = this.transloco.getActiveLang() as I18nLocale;
    try {
      const page = await firstValueFrom(this.taxonomy.listCategories(locale));
      this.categories.set(page.data.map((row) => ({ id: row.id, name: row.name })));
      const first = page.data[0];
      if (first) {
        this.form.controls.categoryId.setValue(first.id);
      }
    } catch (error: unknown) {
      this.errorKey.set(`errors.${knowhubApiErrorCode(error)}`);
    }
  }

  async createDraft(): Promise<void> {
    if (this.form.invalid) {
      return;
    }
    this.creating.set(true);
    this.errorKey.set(null);
    const value = this.form.getRawValue();
    const locale = this.transloco.getActiveLang() as I18nLocale;
    try {
      const payload = createPathRequestSchema.parse({
        categoryId: value.categoryId,
        translations: [{ locale, title: value.title.trim() }],
      });
      const item = await firstValueFrom(this.api.create(payload));
      if (typeof sessionStorage !== 'undefined') {
        writePathBuilderCache(sessionStorage, item.id, { path: item, items: [] });
      }
      await this.router.navigate(['/author/paths', item.id, 'edit']);
    } catch (error: unknown) {
      this.errorKey.set(`errors.${knowhubApiErrorCode(error)}`);
    } finally {
      this.creating.set(false);
    }
  }
}
