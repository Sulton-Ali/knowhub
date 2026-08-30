import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatTableModule } from '@angular/material/table';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { LOCALE_CODES, type LocaleCode, type Tag } from '@knowhub/contracts';

import { knowhubApiErrorCode } from '../api/knowhub-api-error';
import { TaxonomyApiService } from './taxonomy-api.service';

type NameFormGroup = FormGroup<{ name: FormControl<string> }>;
type Selection = { editingId: string | null };

const COLUMNS = ['name', 'slug', 'usageCount', 'edit'] as const;

function makeNameGroup(): NameFormGroup {
  return new FormGroup({ name: new FormControl('', { nonNullable: true }) });
}

/**
 * Tag management — `GET /tags` (ordered by `usage_count`, the only list path; there is
 * no `GET /admin/tags`) and `POST`/`PATCH`/`DELETE /admin/tags` (docs/05-API.md § Content
 * — public reads, § Moderation (admin panel)). Unlike categories, `tags` carries no
 * `is_active` column at all (`04-DATA-MODEL.md` § 2), so `GET /tags` — used for both this
 * screen's listing and, per `TaxonomyApiService`, the all-locales fan-out an edit form
 * prefills from — is never filtered; there is no analogous "can't see it again" gap here.
 */
@Component({
  selector: 'app-tags-admin',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ReactiveFormsModule,
    TranslocoPipe,
    MatButtonModule,
    MatCardModule,
    MatFormFieldModule,
    MatInputModule,
    MatProgressSpinnerModule,
    MatTableModule,
  ],
  template: `
    <header class="mb-6">
      <h1 class="text-2xl font-semibold">{{ 'taxonomyAdmin.tags.title' | transloco }}</h1>
      <p class="text-sm text-gray-600">{{ 'taxonomyAdmin.tags.subtitle' | transloco }}</p>
    </header>

    @if (loading()) {
      <mat-spinner diameter="32" />
    } @else if (loadErrorKey()) {
      <p
        class="rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900"
        role="alert"
      >
        {{ loadErrorKey()! | transloco }}
      </p>
    } @else {
      <div class="mb-6">
        <button mat-stroked-button type="button" (click)="openCreate()">
          {{ 'taxonomyAdmin.tags.addTag' | transloco }}
        </button>
      </div>

      @if (displayTags().length === 0) {
        <p class="text-gray-600">{{ 'taxonomyAdmin.tags.empty' | transloco }}</p>
      } @else {
        <mat-card>
          <table mat-table [dataSource]="displayTags()" class="w-full">
            <ng-container matColumnDef="name">
              <th mat-header-cell *matHeaderCellDef>
                {{ 'taxonomyAdmin.tags.columnName' | transloco }}
              </th>
              <td mat-cell *matCellDef="let row">{{ row.name }}</td>
            </ng-container>
            <ng-container matColumnDef="slug">
              <th mat-header-cell *matHeaderCellDef>
                {{ 'taxonomyAdmin.tags.columnSlug' | transloco }}
              </th>
              <td mat-cell *matCellDef="let row">{{ row.slug }}</td>
            </ng-container>
            <ng-container matColumnDef="usageCount">
              <th mat-header-cell *matHeaderCellDef>
                {{ 'taxonomyAdmin.tags.columnUsage' | transloco }}
              </th>
              <td mat-cell *matCellDef="let row">{{ row.usageCount }}</td>
            </ng-container>
            <ng-container matColumnDef="edit">
              <th mat-header-cell *matHeaderCellDef></th>
              <td mat-cell *matCellDef="let row">
                <button mat-button color="primary" type="button" (click)="openEdit(row)">
                  {{ 'taxonomyAdmin.tags.edit' | transloco }}
                </button>
              </td>
            </ng-container>
            <tr mat-header-row *matHeaderRowDef="columns"></tr>
            <tr mat-row *matRowDef="let row; columns: columns" [attr.data-tag-id]="row.id"></tr>
          </table>
        </mat-card>
      }

      @if (selection(); as sel) {
        <mat-card class="mt-6 max-w-xl p-4">
          <h2 class="mb-3 text-lg font-medium">
            {{
              (sel.editingId
                ? 'taxonomyAdmin.tags.editHeading'
                : 'taxonomyAdmin.tags.createHeading'
              ) | transloco
            }}
          </h2>

          @if (formErrorKey()) {
            <p
              class="mb-4 rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900"
              role="alert"
            >
              {{ formErrorKey()! | transloco }}
            </p>
          }

          <form class="flex flex-col gap-4" [formGroup]="form" (ngSubmit)="submit(sel)">
            <mat-form-field appearance="outline" subscriptSizing="dynamic">
              <mat-label>{{ 'taxonomyAdmin.tags.slug' | transloco }}</mat-label>
              <input matInput formControlName="slug" />
            </mat-form-field>

            @for (locale of locales; track locale) {
              <fieldset class="rounded border border-gray-200 p-3">
                <legend class="px-1 text-sm font-medium">
                  {{ 'common.languageSwitcher.' + locale | transloco }}
                </legend>
                <div [formGroup]="nameGroup(locale)">
                  <mat-form-field appearance="outline" subscriptSizing="dynamic" class="w-full">
                    <mat-label>{{ 'taxonomyAdmin.tags.name' | transloco }}</mat-label>
                    <input matInput formControlName="name" />
                  </mat-form-field>
                </div>
              </fieldset>
            }

            <div class="flex flex-wrap items-center gap-3">
              <button mat-flat-button color="primary" type="submit" [disabled]="submitting()">
                {{ 'taxonomyAdmin.tags.save' | transloco }}
              </button>
              <button mat-button type="button" [disabled]="submitting()" (click)="cancel()">
                {{ 'taxonomyAdmin.tags.cancel' | transloco }}
              </button>
              @if (sel.editingId) {
                <button
                  mat-button
                  color="warn"
                  type="button"
                  [disabled]="submitting()"
                  (click)="delete(sel.editingId)"
                >
                  {{ 'taxonomyAdmin.tags.delete' | transloco }}
                </button>
              }
            </div>
          </form>
        </mat-card>
      }
    }
  `,
})
export class TagsAdminComponent {
  private readonly api = inject(TaxonomyApiService);
  private readonly transloco = inject(TranslocoService);
  private readonly destroyRef = inject(DestroyRef);

  readonly locales = LOCALE_CODES;
  readonly columns = COLUMNS;

  readonly tagsByLocale = signal<Record<LocaleCode, Tag[]> | null>(null);
  readonly displayLocale = signal<LocaleCode>('uz');
  readonly loading = signal(true);
  readonly loadErrorKey = signal<string | null>(null);

  readonly selection = signal<Selection | null>(null);
  readonly submitting = signal(false);
  readonly formErrorKey = signal<string | null>(null);

  readonly form = new FormGroup({
    slug: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
    names: new FormGroup({
      uz: makeNameGroup(),
      ru: makeNameGroup(),
      en: makeNameGroup(),
    }),
  });

  constructor() {
    this.load();
  }

  displayTags(): Tag[] {
    return this.tagsByLocale()?.[this.displayLocale()] ?? [];
  }

  nameGroup(locale: LocaleCode): NameFormGroup {
    return this.form.controls.names.controls[locale];
  }

  openCreate(): void {
    this.formErrorKey.set(null);
    this.form.reset({ slug: '' });
    for (const locale of LOCALE_CODES) {
      this.nameGroup(locale).reset({ name: '' });
    }
    this.selection.set({ editingId: null });
  }

  openEdit(row: Tag): void {
    this.formErrorKey.set(null);
    const byLocale = this.tagsByLocale();
    this.form.reset({ slug: row.slug });
    for (const locale of LOCALE_CODES) {
      const match = byLocale?.[locale]?.find((tag) => tag.id === row.id);
      this.nameGroup(locale).reset({ name: match?.name ?? '' });
    }
    this.selection.set({ editingId: row.id });
  }

  cancel(): void {
    this.selection.set(null);
    this.formErrorKey.set(null);
  }

  submit(sel: Selection): void {
    if (this.submitting()) {
      return;
    }
    const raw = this.form.getRawValue();
    const translations: Partial<Record<LocaleCode, { name: string }>> = {};
    for (const locale of LOCALE_CODES) {
      const name = raw.names[locale].name.trim();
      if (name.length > 0) {
        translations[locale] = { name };
      }
    }

    const activeLocale = this.transloco.getActiveLang() as LocaleCode;
    this.submitting.set(true);
    this.formErrorKey.set(null);

    const body = { slug: raw.slug, translations };
    const request = sel.editingId
      ? this.api.patchTag(sel.editingId, body, activeLocale)
      : this.api.createTag(body, activeLocale);

    request.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => {
        this.submitting.set(false);
        this.selection.set(null);
        this.load();
      },
      error: (error: unknown) => {
        this.submitting.set(false);
        this.formErrorKey.set(`errors.${knowhubApiErrorCode(error)}`);
      },
    });
  }

  delete(id: string): void {
    if (this.submitting()) {
      return;
    }
    this.submitting.set(true);
    this.formErrorKey.set(null);
    this.api
      .deleteTag(id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.submitting.set(false);
          this.selection.set(null);
          this.load();
        },
        error: (error: unknown) => {
          this.submitting.set(false);
          this.formErrorKey.set(`errors.${knowhubApiErrorCode(error)}`);
        },
      });
  }

  private load(): void {
    this.loading.set(true);
    this.loadErrorKey.set(null);
    this.displayLocale.set(this.transloco.getActiveLang() as LocaleCode);
    this.api
      .getTagsAllLocales()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (byLocale) => {
          this.tagsByLocale.set(byLocale);
          this.loading.set(false);
        },
        error: (error: unknown) => {
          this.loadErrorKey.set(`errors.${knowhubApiErrorCode(error)}`);
          this.loading.set(false);
        },
      });
  }
}
