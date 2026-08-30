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
import { LOCALE_CODES, type AdminTagRow, type LocaleCode } from '@knowhub/contracts';

import { knowhubApiErrorCode } from '../api/knowhub-api-error';
import { TaxonomyApiService } from './taxonomy-api.service';

type NameFormGroup = FormGroup<{ name: FormControl<string> }>;
type Selection = { editingId: string | null };
type DisplayTagRow = { id: string; slug: string; usageCount: number; displayName: string };

const COLUMNS = ['name', 'slug', 'usageCount', 'edit'] as const;

function makeNameGroup(): NameFormGroup {
  return new FormGroup({ name: new FormControl('', { nonNullable: true }) });
}

/**
 * Tag management — `GET /admin/tags` (flat rows, every locale it has a real translation
 * for — Phase 7 T12b) and `POST`/`PATCH`/`DELETE /admin/tags` (docs/05-API.md § Moderation
 * (admin panel)). Unlike categories, `tags` carries no `is_active` column at all
 * (`04-DATA-MODEL.md` § 2), so there is no "can't see it again" gap for tags.
 *
 * Prefilling the edit form's per-locale `name` reads straight off the selected row's own
 * `translations` map — a locale absent from that map means no real translation exists
 * yet, so its field starts EMPTY, never borrowed from another locale (Phase 7 T11c fix
 * pass; `TaxonomyApiService`'s header comment has the full "fallback resurrection"
 * writeup this fixes). The list's own display name falls back to the row's `slug` when
 * the ADMIN'S OWN UI locale has no translation — display only, never fed back as a value.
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
              <td mat-cell *matCellDef="let row">{{ row.displayName }}</td>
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
                <button mat-button color="primary" type="button" (click)="openEditById(row.id)">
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
            </div>
          </form>

          @if (sel.editingId) {
            <div class="mt-6 border-t pt-4">
              @if (deleteArmed()) {
                <div class="flex items-center gap-3">
                  <span class="text-sm text-red-900">{{
                    'taxonomyAdmin.tags.confirmDelete' | transloco
                  }}</span>
                  <button
                    mat-flat-button
                    color="warn"
                    type="button"
                    [disabled]="submitting()"
                    (click)="confirmDelete(sel.editingId)"
                  >
                    {{ 'taxonomyAdmin.tags.confirmButton' | transloco }}
                  </button>
                  <button
                    mat-button
                    type="button"
                    [disabled]="submitting()"
                    (click)="deleteArmed.set(false)"
                  >
                    {{ 'taxonomyAdmin.tags.cancelButton' | transloco }}
                  </button>
                </div>
              } @else {
                <button
                  mat-stroked-button
                  color="warn"
                  type="button"
                  (click)="deleteArmed.set(true)"
                >
                  {{ 'taxonomyAdmin.tags.delete' | transloco }}
                </button>
              }
            </div>
          }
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

  readonly rows = signal<AdminTagRow[]>([]);
  readonly loading = signal(true);
  readonly loadErrorKey = signal<string | null>(null);

  readonly selection = signal<Selection | null>(null);
  readonly submitting = signal(false);
  readonly formErrorKey = signal<string | null>(null);
  readonly deleteArmed = signal(false);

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

  displayTags(): DisplayTagRow[] {
    const displayLocale = this.transloco.getActiveLang() as LocaleCode;
    return this.rows().map((row) => ({
      id: row.id,
      slug: row.slug,
      usageCount: row.usageCount,
      displayName: row.translations[displayLocale]?.name ?? row.slug,
    }));
  }

  nameGroup(locale: LocaleCode): NameFormGroup {
    return this.form.controls.names.controls[locale];
  }

  openCreate(): void {
    this.formErrorKey.set(null);
    this.deleteArmed.set(false);
    this.form.reset({ slug: '' });
    for (const locale of LOCALE_CODES) {
      this.nameGroup(locale).reset({ name: '' });
    }
    this.selection.set({ editingId: null });
  }

  openEditById(id: string): void {
    const row = this.rows().find((tag) => tag.id === id);
    if (row) {
      this.openEdit(row);
    }
  }

  openEdit(row: AdminTagRow): void {
    this.formErrorKey.set(null);
    this.deleteArmed.set(false);
    this.form.reset({ slug: row.slug });
    for (const locale of LOCALE_CODES) {
      this.nameGroup(locale).reset({ name: row.translations[locale]?.name ?? '' });
    }
    this.selection.set({ editingId: row.id });
  }

  cancel(): void {
    this.selection.set(null);
    this.formErrorKey.set(null);
    this.deleteArmed.set(false);
  }

  submit(sel: Selection): void {
    if (this.submitting()) {
      return;
    }
    if (this.form.invalid) {
      this.form.markAllAsTouched();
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

  confirmDelete(id: string): void {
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
          this.deleteArmed.set(false);
          this.selection.set(null);
          this.load();
        },
        error: (error: unknown) => {
          this.submitting.set(false);
          this.deleteArmed.set(false);
          this.formErrorKey.set(`errors.${knowhubApiErrorCode(error)}`);
        },
      });
  }

  private load(): void {
    this.loading.set(true);
    this.loadErrorKey.set(null);
    this.api
      .getAdminTags()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (rows) => {
          this.rows.set(rows);
          this.loading.set(false);
        },
        error: (error: unknown) => {
          this.loadErrorKey.set(`errors.${knowhubApiErrorCode(error)}`);
          this.loading.set(false);
        },
      });
  }
}
