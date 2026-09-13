import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  effect,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { LOCALE_CODES, type AdminTagRow, type LocaleCode } from '@knowhub/contracts';

import { knowhubApiErrorCode } from '../api/knowhub-api-error';
import {
  DialogShellComponent,
  KhDialogFooterDirective,
} from '../shared/dialog/dialog-shell.component';
import { TaxonomyApiService } from './taxonomy-api.service';

/** `KhDialogService.open`'s `data` for this dialog — a discriminated union so `row` is
 * only ever accessed where it actually exists (`'edit'` mode); `'create'` mode carries no
 * row at all, rather than an optional field a `'create'` caller could still (wrongly)
 * supply or an `'edit'` handler could forget to check. */
export type TagFormDialogData = { mode: 'create' } | { mode: 'edit'; row: AdminTagRow };

/** Closed result — `true` when the save or delete succeeded (the opener should reload
 * its list), `undefined` when the dialog closes with no change: Cancel or the close
 * button are the only two ways to do that — `disableClose: true` (`TagsAdminComponent`'s
 * `KhDialogService.open` call) means Escape does NOT close this dialog. */
export type TagFormDialogResult = true | undefined;

type NameFormGroup = FormGroup<{ name: FormControl<string> }>;

function makeNameGroup(): NameFormGroup {
  return new FormGroup({ name: new FormControl('', { nonNullable: true }) });
}

/** Same shared form-field control classes as `TagsAdminComponent`'s previous inline
 * form (and `BadgeFormComponent`'s, `../badges`) — duplicated here rather than exported,
 * matching this codebase's existing per-form-component duplication of these constants. */
const LABEL_CLASS = 'text-[var(--kh-text-xs)] font-medium text-[var(--kh-color-text-2)]';
const INPUT_CLASS =
  'h-[var(--kh-control-height)] w-full rounded-[var(--kh-radius-control)] border border-[var(--kh-color-border-strong)] bg-[var(--kh-color-surface)] px-3 text-[var(--kh-text-base)] text-[var(--kh-color-ink)] placeholder:text-[var(--kh-color-text-3)]';
const FIELD_ERROR_CLASS = 'text-[var(--kh-text-xs)] text-[var(--kh-status-rejected-text)]';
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
 * Create/edit form for a single tag, opened via `KhDialogService.open` from
 * `TagsAdminComponent` — Phase 7.5 owner feedback 2026-09-13 ("create/edit forms should
 * open in a dialog/modal, not under the table"). Same fields, same validation and the
 * same `TaxonomyApiService` calls as the inline form it replaces; only the chrome moved.
 *
 * The slug field is the only required field (this task's brief said "no new fields" —
 * this ports the inline form's own `Validators.required` on `slug`, not a new one) — a
 * per-locale `name` is optional, same reasoning `TaxonomyApiService`'s header comment
 * gives (a tag need not have every locale translated yet).
 *
 * The fields live in a real `<form id="tag-form">` so pressing Enter in any field submits
 * (browser implicit submission) — the footer's Save button is `type="submit" form="tag-form"`
 * rather than a click handler, since `[khFooter]` content is projected as a SIBLING of the
 * body (`dialog-shell.component.ts`), outside this `<form>`'s own DOM subtree; the `form`
 * attribute is the standard HTML way to associate a button with a form it isn't nested in.
 *
 * Delete (edit mode only) keeps the inline form's two-step arm/confirm, now living in the
 * dialog's `[khFooter]` row alongside Cancel/Save (`mr-auto` on its wrapper pushes it to
 * the row's start while Cancel/Save stay at the end, `dialog-shell.component.ts`'s footer
 * row is `justify-end`). Arming delete moves focus to the Confirm button and announces the
 * warning via `role="alert"`, since nothing else visually indicates the mode change.
 */
@Component({
  selector: 'app-tag-form-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ReactiveFormsModule, TranslocoPipe, DialogShellComponent, KhDialogFooterDirective],
  template: `
    <kh-dialog-shell
      [heading]="
        (data.mode === 'edit'
          ? 'taxonomyAdmin.tags.editHeading'
          : 'taxonomyAdmin.tags.createHeading'
        ) | transloco
      "
      [closeDisabled]="submitting()"
    >
      @if (formErrorKey()) {
        <p [class]="ERROR_BANNER_CLASS + ' mb-4'" role="alert">
          {{ formErrorKey()! | transloco }}
        </p>
      }

      <form id="tag-form" [formGroup]="form" (ngSubmit)="save()" class="flex flex-col gap-4">
        <div class="flex flex-col gap-1">
          <label for="tag-slug" [class]="LABEL_CLASS">{{
            'taxonomyAdmin.tags.slug' | transloco
          }}</label>
          <input
            id="tag-slug"
            type="text"
            [formControl]="form.controls.slug"
            [class]="INPUT_CLASS"
            [attr.aria-invalid]="slugInvalid() ? true : null"
            [attr.aria-describedby]="slugInvalid() ? 'tag-slug-error' : null"
          />
          @if (slugInvalid()) {
            <p id="tag-slug-error" [class]="FIELD_ERROR_CLASS" role="alert">
              {{ 'taxonomyAdmin.tags.slugRequired' | transloco }}
            </p>
          }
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
      </form>

      @if (data.mode === 'edit') {
        <div khFooter class="mr-auto flex items-center gap-3">
          @if (deleteArmed()) {
            <span [class]="FIELD_ERROR_CLASS" role="alert">{{
              'taxonomyAdmin.tags.confirmDelete' | transloco
            }}</span>
            <button
              #confirmDeleteButton
              type="button"
              [class]="BTN_DANGER_FLAT"
              [disabled]="submitting()"
              (click)="confirmDelete()"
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
          } @else {
            <button
              type="button"
              [class]="BTN_DANGER_STROKED"
              [disabled]="submitting()"
              (click)="deleteArmed.set(true)"
            >
              {{ 'taxonomyAdmin.tags.delete' | transloco }}
            </button>
          }
        </div>
      }
      <button
        khFooter
        type="button"
        [class]="BTN_SECONDARY"
        [disabled]="submitting()"
        (click)="dialogRef.close()"
      >
        {{ 'taxonomyAdmin.tags.cancel' | transloco }}
      </button>
      <button
        khFooter
        type="submit"
        form="tag-form"
        [class]="BTN_PRIMARY"
        [disabled]="submitting()"
      >
        {{ 'taxonomyAdmin.tags.save' | transloco }}
      </button>
    </kh-dialog-shell>
  `,
})
export class TagFormDialogComponent {
  protected readonly data = inject<TagFormDialogData>(DIALOG_DATA);
  protected readonly dialogRef = inject(DialogRef<TagFormDialogResult, TagFormDialogComponent>);
  private readonly api = inject(TaxonomyApiService);
  private readonly transloco = inject(TranslocoService);
  private readonly destroyRef = inject(DestroyRef);

  private readonly confirmDeleteButton =
    viewChild<ElementRef<HTMLButtonElement>>('confirmDeleteButton');

  protected readonly LABEL_CLASS = LABEL_CLASS;
  protected readonly INPUT_CLASS = INPUT_CLASS;
  protected readonly FIELD_ERROR_CLASS = FIELD_ERROR_CLASS;
  protected readonly ERROR_BANNER_CLASS = ERROR_BANNER_CLASS;
  protected readonly BTN_PRIMARY = BTN_PRIMARY;
  protected readonly BTN_SECONDARY = BTN_SECONDARY;
  protected readonly BTN_DANGER_STROKED = BTN_DANGER_STROKED;
  protected readonly BTN_DANGER_FLAT = BTN_DANGER_FLAT;

  readonly locales = LOCALE_CODES;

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
    if (this.data.mode === 'edit') {
      const row = this.data.row;
      this.form.patchValue({ slug: row.slug });
      for (const locale of LOCALE_CODES) {
        this.nameGroup(locale).patchValue({ name: row.translations[locale]?.name ?? '' });
      }
    }

    // Move focus to the Confirm button the moment delete is armed — nothing else in the
    // footer visually flags the mode change, so a keyboard/screen-reader user landed on
    // the (now-removed) "Delete" button would otherwise lose their place entirely.
    effect(() => {
      if (this.deleteArmed()) {
        this.confirmDeleteButton()?.nativeElement.focus();
      }
    });
  }

  nameGroup(locale: LocaleCode): NameFormGroup {
    return this.form.controls.names.controls[locale];
  }

  slugInvalid(): boolean {
    const control = this.form.controls.slug;
    return control.invalid && control.touched;
  }

  save(): void {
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
    const request =
      this.data.mode === 'edit'
        ? this.api.patchTag(this.data.row.id, body, activeLocale)
        : this.api.createTag(body, activeLocale);

    request.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => {
        this.submitting.set(false);
        this.dialogRef.close(true);
      },
      error: (error: unknown) => {
        this.submitting.set(false);
        this.formErrorKey.set(`errors.${knowhubApiErrorCode(error)}`);
      },
    });
  }

  confirmDelete(): void {
    if (this.submitting() || this.data.mode !== 'edit') {
      return;
    }
    this.submitting.set(true);
    this.formErrorKey.set(null);
    this.api
      .deleteTag(this.data.row.id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.submitting.set(false);
          this.deleteArmed.set(false);
          this.dialogRef.close(true);
        },
        error: (error: unknown) => {
          this.submitting.set(false);
          this.deleteArmed.set(false);
          this.formErrorKey.set(`errors.${knowhubApiErrorCode(error)}`);
        },
      });
  }
}
