import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { LOCALE_CODES, type AdminTagRow, type LocaleCode } from '@knowhub/contracts';

import { knowhubApiErrorCode } from '../api/knowhub-api-error';
import { TaxonomyApiService } from './taxonomy-api.service';

type NameFormGroup = FormGroup<{ name: FormControl<string> }>;
type Selection = { editingId: string | null };
type DisplayTagRow = { id: string; slug: string; usageCount: number; displayName: string };

function makeNameGroup(): NameFormGroup {
  return new FormGroup({ name: new FormControl('', { nonNullable: true }) });
}

/** Shared form-field control classes — same as `BadgeFormComponent`'s (`../badges`). */
const LABEL_CLASS = 'text-[var(--kh-text-xs)] font-medium text-[var(--kh-color-text-2)]';
const INPUT_CLASS =
  'h-[var(--kh-control-height)] w-full rounded-[var(--kh-radius-control)] border border-[var(--kh-color-border-strong)] bg-[var(--kh-color-surface)] px-3 text-[var(--kh-text-base)] text-[var(--kh-color-ink)] placeholder:text-[var(--kh-color-text-3)]';
const ERROR_BANNER_CLASS =
  'rounded-[var(--kh-radius-control)] border border-[var(--kh-status-rejected-border)] bg-[var(--kh-status-rejected-bg)] px-3 py-2 text-[var(--kh-text-sm)] text-[var(--kh-status-rejected-text)]';
const BTN_PRIMARY =
  'flex h-[var(--kh-control-height)] items-center justify-center rounded-[var(--kh-radius-control)] bg-[var(--kh-color-accent)] px-4 text-[var(--kh-text-base)] font-medium text-white hover:bg-[var(--kh-color-accent-hover)] disabled:cursor-not-allowed disabled:opacity-60';
const BTN_SECONDARY =
  'flex h-[var(--kh-control-height)] items-center justify-center rounded-[var(--kh-radius-control)] border border-[var(--kh-color-border-strong)] bg-[var(--kh-color-surface)] px-4 text-[var(--kh-text-base)] font-medium text-[var(--kh-color-text-2)] disabled:cursor-not-allowed disabled:opacity-60';
const BTN_DANGER_STROKED =
  'flex h-8 items-center justify-center rounded-[var(--kh-radius-control)] border border-[var(--kh-status-rejected-border)] bg-[var(--kh-color-surface)] px-3 text-[var(--kh-text-sm)] font-medium text-[var(--kh-status-rejected-text)] hover:bg-[var(--kh-status-rejected-bg)] disabled:cursor-not-allowed disabled:opacity-60';
const BTN_DANGER_FLAT =
  'flex h-8 items-center justify-center rounded-[var(--kh-radius-control)] bg-[var(--kh-status-rejected-text)] px-3 text-[var(--kh-text-sm)] font-medium text-white disabled:cursor-not-allowed disabled:opacity-60';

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
 *
 * Restyled to the design system (Phase 7.5 C5, `docs/06-ROADMAP.md`) — card-wrapped table,
 * plain form controls and a real empty state (icon + heading + hint). Angular Material is
 * dropped, same posture as every other C2–C4 restyle. List/form logic and API calls are
 * unchanged — this is a pure restyle.
 */
@Component({
  selector: 'app-tags-admin',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ReactiveFormsModule, TranslocoPipe],
  template: `
    <header class="mb-5 flex flex-col gap-1">
      <h1 class="text-[var(--kh-text-xl)] font-semibold tracking-[-0.01em]">
        {{ 'taxonomyAdmin.tags.title' | transloco }}
      </h1>
      <p class="text-[var(--kh-text-sm)] text-[var(--kh-color-text-2)]">
        {{ 'taxonomyAdmin.tags.subtitle' | transloco }}
      </p>
    </header>

    @if (loading()) {
      <div class="flex justify-center py-16">
        <div
          class="h-8 w-8 animate-spin rounded-full border-2 border-[var(--kh-color-border)] border-t-[var(--kh-color-accent)]"
          role="status"
        ></div>
      </div>
    } @else if (loadErrorKey()) {
      <p [class]="ERROR_BANNER_CLASS" role="alert">{{ loadErrorKey()! | transloco }}</p>
    } @else {
      <div class="mb-5">
        <button type="button" [class]="BTN_SECONDARY" (click)="openCreate()">
          {{ 'taxonomyAdmin.tags.addTag' | transloco }}
        </button>
      </div>

      @if (displayTags().length === 0) {
        <div
          class="flex flex-col items-center gap-3 rounded-[var(--kh-radius-card)] border border-[var(--kh-color-border)] bg-[var(--kh-color-surface)] px-6 py-16 text-center"
        >
          <span
            class="flex h-12 w-12 items-center justify-center rounded-full bg-[var(--kh-color-subtle)] text-[var(--kh-color-text-3)]"
          >
            <svg
              width="22"
              height="22"
              viewBox="0 0 20 20"
              fill="none"
              stroke="currentColor"
              stroke-width="1.5"
              aria-hidden="true"
            >
              <path d="M2.5 2.5 H9 L17.5 11 L11 17.5 L2.5 9 Z"></path>
              <circle cx="6" cy="6" r="1.2" fill="currentColor" stroke="none"></circle>
            </svg>
          </span>
          <div class="flex flex-col gap-1">
            <p class="text-[var(--kh-text-base)] font-semibold">
              {{ 'taxonomyAdmin.tags.empty' | transloco }}
            </p>
            <p class="text-[var(--kh-text-sm)] text-[var(--kh-color-text-2)]">
              {{ 'taxonomyAdmin.tags.emptyHint' | transloco }}
            </p>
          </div>
        </div>
      } @else {
        <div
          class="overflow-hidden rounded-[var(--kh-radius-card)] border border-[var(--kh-color-border)] bg-[var(--kh-color-surface)] shadow-[var(--kh-shadow-sm)]"
        >
          <div
            class="grid grid-cols-[2fr_1.5fr_1fr_0.8fr] gap-2 border-b border-[var(--kh-color-border)] bg-[var(--kh-color-page)] px-5 py-[10px] text-[12px] font-medium tracking-[0.04em] text-[var(--kh-color-text-2)] uppercase"
          >
            <div>{{ 'taxonomyAdmin.tags.columnName' | transloco }}</div>
            <div>{{ 'taxonomyAdmin.tags.columnSlug' | transloco }}</div>
            <div>{{ 'taxonomyAdmin.tags.columnUsage' | transloco }}</div>
            <div></div>
          </div>

          @for (row of displayTags(); track row.id) {
            <div
              class="grid grid-cols-[2fr_1.5fr_1fr_0.8fr] items-center gap-2 border-b border-[var(--kh-color-subtle)] px-5 py-[13px] text-[14px] last:border-b-0"
              [attr.data-tag-id]="row.id"
            >
              <div class="truncate font-medium">{{ row.displayName }}</div>
              <div
                class="truncate text-[13px] text-[var(--kh-color-text-2)]"
                style="font-family: var(--kh-font-mono)"
              >
                {{ row.slug }}
              </div>
              <div style="font-family: var(--kh-font-mono)">{{ row.usageCount }}</div>
              <div class="text-right">
                <button
                  type="button"
                  class="cursor-pointer text-[13px] font-medium text-[var(--kh-color-accent)] hover:text-[var(--kh-color-accent-hover)]"
                  (click)="openEditById(row.id)"
                >
                  {{ 'taxonomyAdmin.tags.edit' | transloco }}
                </button>
              </div>
            </div>
          }
        </div>
      }

      @if (selection(); as sel) {
        <div
          class="mt-6 max-w-xl rounded-[var(--kh-radius-card)] border border-[var(--kh-color-border)] bg-[var(--kh-color-surface)] p-5 shadow-[var(--kh-shadow-sm)]"
        >
          <h2 class="mb-4 text-[var(--kh-text-md)] font-semibold">
            {{
              (sel.editingId
                ? 'taxonomyAdmin.tags.editHeading'
                : 'taxonomyAdmin.tags.createHeading'
              ) | transloco
            }}
          </h2>

          @if (formErrorKey()) {
            <p [class]="ERROR_BANNER_CLASS + ' mb-4'" role="alert">
              {{ formErrorKey()! | transloco }}
            </p>
          }

          <form class="flex flex-col gap-4" [formGroup]="form" (ngSubmit)="submit(sel)">
            <div class="flex flex-col gap-1">
              <label for="tag-slug" [class]="LABEL_CLASS">{{
                'taxonomyAdmin.tags.slug' | transloco
              }}</label>
              <input id="tag-slug" type="text" formControlName="slug" [class]="INPUT_CLASS" />
            </div>

            @for (locale of locales; track locale) {
              <fieldset
                class="rounded-[var(--kh-radius-control)] border border-[var(--kh-color-border)] p-3"
              >
                <legend class="px-1 text-[var(--kh-text-sm)] font-medium">
                  {{ 'common.languageSwitcher.' + locale | transloco }}
                </legend>
                <div [formGroup]="nameGroup(locale)" class="flex flex-col gap-1">
                  <label [for]="'tag-name-' + locale" [class]="LABEL_CLASS">{{
                    'taxonomyAdmin.tags.name' | transloco
                  }}</label>
                  <input
                    [id]="'tag-name-' + locale"
                    type="text"
                    formControlName="name"
                    [class]="INPUT_CLASS"
                  />
                </div>
              </fieldset>
            }

            <div class="flex flex-wrap items-center gap-3">
              <button type="submit" [class]="BTN_PRIMARY" [disabled]="submitting()">
                {{ 'taxonomyAdmin.tags.save' | transloco }}
              </button>
              <button
                type="button"
                [class]="BTN_SECONDARY"
                [disabled]="submitting()"
                (click)="cancel()"
              >
                {{ 'taxonomyAdmin.tags.cancel' | transloco }}
              </button>
            </div>
          </form>

          @if (sel.editingId) {
            <div class="mt-6 border-t border-[var(--kh-color-border)] pt-4">
              @if (deleteArmed()) {
                <div class="flex items-center gap-3">
                  <span class="text-[var(--kh-text-sm)] text-[var(--kh-status-rejected-text)]">{{
                    'taxonomyAdmin.tags.confirmDelete' | transloco
                  }}</span>
                  <button
                    type="button"
                    [class]="BTN_DANGER_FLAT"
                    [disabled]="submitting()"
                    (click)="confirmDelete(sel.editingId)"
                  >
                    {{ 'taxonomyAdmin.tags.confirmButton' | transloco }}
                  </button>
                  <button
                    type="button"
                    [class]="BTN_SECONDARY"
                    [disabled]="submitting()"
                    (click)="deleteArmed.set(false)"
                  >
                    {{ 'taxonomyAdmin.tags.cancelButton' | transloco }}
                  </button>
                </div>
              } @else {
                <button type="button" [class]="BTN_DANGER_STROKED" (click)="deleteArmed.set(true)">
                  {{ 'taxonomyAdmin.tags.delete' | transloco }}
                </button>
              }
            </div>
          }
        </div>
      }
    }
  `,
})
export class TagsAdminComponent {
  private readonly api = inject(TaxonomyApiService);
  private readonly transloco = inject(TranslocoService);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly LABEL_CLASS = LABEL_CLASS;
  protected readonly INPUT_CLASS = INPUT_CLASS;
  protected readonly ERROR_BANNER_CLASS = ERROR_BANNER_CLASS;
  protected readonly BTN_PRIMARY = BTN_PRIMARY;
  protected readonly BTN_SECONDARY = BTN_SECONDARY;
  protected readonly BTN_DANGER_STROKED = BTN_DANGER_STROKED;
  protected readonly BTN_DANGER_FLAT = BTN_DANGER_FLAT;

  readonly locales = LOCALE_CODES;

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
