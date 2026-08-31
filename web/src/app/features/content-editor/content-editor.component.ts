import { DatePipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import {
  createContentRequestSchema,
  type ContentAuthoringDetailResponse,
  type ProseMirrorJson,
} from '@knowhub/contracts';
import { I18N_LOCALES, type I18nLocale } from '@knowhub/i18n';
import { firstValueFrom } from 'rxjs';

import { ContentAuthoringApiService } from '../../api/content-authoring-api.service';
import { knowhubApiErrorCode } from '../../api/knowhub-api-error';
import { createDebouncedAutosave } from './debounced-autosave';
import { resolveLocaleEditorState } from './content-editor-locale-state';
import { KnowhubRichTextEditorComponent } from './knowhub-rich-text-editor.component';
import { stripRichTextJsonForAllowList } from './strip-rich-text-json';
import {
  emptyBodyJson,
  readTranslationDraft,
  writeTranslationDraft,
  type TranslationDraftSnapshot,
} from './translation-draft-cache';

type SaveState = 'idle' | 'pending' | 'saving' | 'saved' | 'error';

/**
 * `rejected --> draft: teacher edits` (docs/05-API.md § Content — authoring): `PATCH
 * /content/{id}` and the translation writers accept a `rejected` item, same as `draft`,
 * and the first successful write reopens it. `published`/`in_review`/`archived` stay
 * out of this editor (published edits stage through a revision this surface does not
 * build; the other two have no direct-write path at all).
 */
const EDITABLE_STATUSES = new Set(['draft', 'rejected']);

@Component({
  selector: 'app-content-editor',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    ReactiveFormsModule,
    TranslocoPipe,
    DatePipe,
    KnowhubRichTextEditorComponent,
  ],
  template: `
    <div class="mx-auto flex max-w-3xl flex-col gap-6">
      <header class="flex flex-wrap items-center justify-between gap-3">
        <div class="flex flex-col gap-1">
          <a
            routerLink="/author/content"
            class="w-fit text-sm font-medium text-accent hover:text-accent-hover"
          >
            {{ 'contentEditor.backToMine' | transloco }}
          </a>
          <h1 class="text-2xl font-semibold tracking-tight text-ink">
            {{ 'contentEditor.editTitle' | transloco }}
          </h1>
        </div>
        <div class="flex items-center gap-3">
          <span class="text-[13px] text-muted">{{ saveStateLabel() | transloco }}</span>
          <button
            type="button"
            class="inline-flex h-9 items-center rounded-control bg-accent px-4 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-50"
            [disabled]="submitting() || detail()?.status !== 'draft'"
            (click)="submitForReview()"
          >
            {{ 'contentEditor.submit' | transloco }}
          </button>
        </div>
      </header>

      @if (loadErrorKey()) {
        <p class="rounded-card border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900">
          {{ loadErrorKey()! | transloco }}
        </p>
      } @else if (detail()) {
        @if (rejectionBanner(); as review) {
          <div
            class="rounded-card border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900"
            data-testid="content-editor-rejection-banner"
          >
            <p class="font-semibold" data-testid="content-editor-rejection-decision">
              {{ 'contentEditor.latestReview.decision.' + review.decision | transloco }}
            </p>
            @if (review.reason) {
              <p class="mt-1" data-testid="content-editor-rejection-reason">{{ review.reason }}</p>
            }
            <p class="mt-1 text-xs text-red-700" data-testid="content-editor-rejection-date">
              {{ review.createdAt | date: 'mediumDate' }}
            </p>
          </div>
        }
        <div class="flex gap-1 border-b border-border">
          @for (loc of locales; track loc) {
            <button
              type="button"
              class="border-b-2 px-3 py-2 text-sm font-medium"
              [class.border-accent]="activeLocale() === loc"
              [class.text-ink]="activeLocale() === loc"
              [class.border-transparent]="activeLocale() !== loc"
              [class.text-muted]="activeLocale() !== loc"
              (click)="switchLocale(loc)"
            >
              {{ 'common.languageSwitcher.' + loc | transloco }}
            </button>
          }
        </div>

        <form
          class="flex flex-col gap-4 rounded-card border border-border bg-surface p-5 shadow-card"
          [formGroup]="form"
        >
          <label class="flex flex-col gap-1.5">
            <span class="text-sm font-medium text-ink">{{
              'contentEditor.fields.title' | transloco
            }}</span>
            <input
              type="text"
              class="w-full rounded-control border border-border px-3 py-2 text-sm text-ink focus:border-accent focus:outline-none"
              formControlName="title"
            />
          </label>
          <label class="flex flex-col gap-1.5">
            <span class="text-sm font-medium text-ink">{{
              'contentEditor.fields.slug' | transloco
            }}</span>
            <input
              type="text"
              class="w-full rounded-control border border-border px-3 py-2 text-sm text-ink focus:border-accent focus:outline-none"
              formControlName="slug"
            />
          </label>
          <label class="flex flex-col gap-1.5">
            <span class="text-sm font-medium text-ink">{{
              'contentEditor.fields.summary' | transloco
            }}</span>
            <textarea
              rows="2"
              class="w-full rounded-control border border-border px-3 py-2 text-sm text-ink focus:border-accent focus:outline-none"
              formControlName="summary"
            ></textarea>
          </label>
        </form>

        <section class="flex flex-col gap-2">
          <h2 class="text-lg font-semibold text-ink">
            {{ 'contentEditor.bodyHeading' | transloco }}
          </h2>
          <app-knowhub-rich-text-editor
            [initialJson]="bodyJson()"
            (bodyJsonChange)="onBodyChange($event)"
          />
        </section>
      } @else {
        <p class="text-sm text-muted">{{ 'content.loading' | transloco }}</p>
      }
    </div>
  `,
})
export class ContentEditorComponent {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly api = inject(ContentAuthoringApiService);

  readonly locales = I18N_LOCALES;

  readonly detail = signal<ContentAuthoringDetailResponse | null>(null);
  readonly activeLocale = signal<I18nLocale>('uz');
  readonly bodyJson = signal<ProseMirrorJson>(emptyBodyJson());
  readonly canPersist = signal(false);
  readonly saveState = signal<SaveState>('idle');
  readonly loadErrorKey = signal<string | null>(null);
  readonly submitting = signal(false);

  /**
   * Shown only while the item is actually `rejected` — the unaddressed-decision window
   * (docs/05-API.md § Content — authoring). Once the first edit reopens it to `draft` the
   * cue has done its job and the banner drops away, even though `latestReview` itself
   * keeps recording the old decision until the next one. `decision` (not `status`)
   * carries the `rejected` vs `changes_requested` label distinction.
   *
   * Relies on the server invariant that `status === 'rejected'` implies `latestReview`
   * is that SAME decision (`rejected` or `changes_requested`) — the status column has no
   * other way to reach `rejected`, so this never falls back to rendering a stale
   * `approved` label for a currently-rejected item; the `!current.latestReview` guard is
   * only for the `null`-before-first-decision case the type still allows.
   */
  readonly rejectionBanner = computed(() => {
    const current = this.detail();
    if (!current || current.status !== 'rejected' || !current.latestReview) {
      return null;
    }
    return current.latestReview;
  });

  readonly form = new FormGroup({
    title: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
    slug: new FormControl('', { nonNullable: true }),
    summary: new FormControl('', { nonNullable: true }),
  });

  private contentId = '';
  private dirty = false;
  private autosave = createDebouncedAutosave(1500, () => this.persistActiveLocale());

  constructor() {
    this.form.valueChanges.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => {
      this.markDirty();
    });

    void this.bootstrap();
  }

  saveStateLabel(): string {
    switch (this.saveState()) {
      case 'pending':
        return 'contentEditor.saveState.pending';
      case 'saving':
        return 'contentEditor.saveState.saving';
      case 'saved':
        return 'contentEditor.saveState.saved';
      case 'error':
        return 'contentEditor.saveState.error';
      default:
        return 'contentEditor.saveState.idle';
    }
  }

  onBodyChange(json: ProseMirrorJson): void {
    this.bodyJson.set(stripRichTextJsonForAllowList(json));
    this.markDirty();
  }

  async switchLocale(next: I18nLocale): Promise<void> {
    if (next === this.activeLocale()) {
      return;
    }
    await this.autosave.flush();
    this.flushDraftToCache();
    this.activeLocale.set(next);
    this.applyLocaleEditorState();
  }

  async submitForReview(): Promise<void> {
    if (!this.contentId) {
      return;
    }
    await this.autosave.flush();
    this.submitting.set(true);
    try {
      const updated = await firstValueFrom(this.api.submit(this.contentId));
      const refreshed = await firstValueFrom(this.api.getById(this.contentId));
      this.detail.set(refreshed);
      this.canPersist.set(true);
      void updated;
      this.saveState.set('saved');
    } catch (error) {
      this.loadErrorKey.set(`errors.${knowhubApiErrorCode(error)}`);
    } finally {
      this.submitting.set(false);
    }
  }

  private markDirty(): void {
    if (!this.isEditableStatus() || !this.canPersist()) {
      return;
    }
    this.dirty = true;
    this.saveState.set('pending');
    this.autosave.schedule();
  }

  private flushDraftToCache(): void {
    if (!this.contentId || typeof sessionStorage === 'undefined') {
      return;
    }
    writeTranslationDraft(sessionStorage, this.contentId, this.activeLocale(), this.snapshot());
  }

  private snapshot(): TranslationDraftSnapshot {
    return {
      title: this.form.controls.title.value,
      slug: this.form.controls.slug.value,
      summary: this.form.controls.summary.value,
      bodyJson: this.bodyJson(),
    };
  }

  private applyLocaleEditorState(): void {
    const locale = this.activeLocale();
    const cached =
      typeof sessionStorage !== 'undefined'
        ? readTranslationDraft(sessionStorage, this.contentId, locale)
        : null;
    const state = resolveLocaleEditorState({
      detail: this.detail(),
      locale,
      sessionCache: cached,
    });
    this.form.setValue(
      { title: state.title, slug: state.slug, summary: state.summary },
      { emitEvent: false },
    );
    this.bodyJson.set(state.bodyJson);
    this.canPersist.set(state.canPersist);
    this.dirty = false;
    this.saveState.set('idle');
  }

  private isEditableStatus(): boolean {
    const status = this.detail()?.status;
    return status !== undefined && EDITABLE_STATUSES.has(status);
  }

  private async persistActiveLocale(): Promise<void> {
    if (!this.dirty || !this.contentId || !this.isEditableStatus() || !this.canPersist()) {
      return;
    }
    const title = this.form.controls.title.value.trim();
    if (!title) {
      return;
    }

    this.saveState.set('saving');
    const locale = this.activeLocale();
    const body: TranslationDraftSnapshot = {
      ...this.snapshot(),
      bodyJson: stripRichTextJsonForAllowList(this.snapshot().bodyJson),
    };

    try {
      await firstValueFrom(
        this.api.upsertTranslation(this.contentId, locale, {
          title,
          slug: body.slug.trim() || undefined,
          summary: body.summary.trim() || undefined,
          bodyJson: body.bodyJson,
        }),
      );
      const refreshed = await firstValueFrom(this.api.getById(this.contentId));
      this.detail.set(refreshed);
      this.dirty = false;
      this.saveState.set('saved');
      if (typeof sessionStorage !== 'undefined') {
        writeTranslationDraft(sessionStorage, this.contentId, locale, body);
      }
    } catch (error) {
      this.saveState.set('error');
      this.loadErrorKey.set(`errors.${knowhubApiErrorCode(error)}`);
    }
  }

  private async bootstrap(): Promise<void> {
    const id = this.route.snapshot.paramMap.get('id');
    if (!id) {
      await this.router.navigate(['/author/content']);
      return;
    }
    this.contentId = id;

    try {
      const detail = await firstValueFrom(this.api.getById(id));
      if (!EDITABLE_STATUSES.has(detail.status)) {
        this.loadErrorKey.set('contentEditor.errors.notDraft');
        return;
      }
      this.detail.set(detail);
      this.activeLocale.set(detail.originalLocale);
      this.applyLocaleEditorState();
    } catch (error) {
      this.loadErrorKey.set(`errors.${knowhubApiErrorCode(error)}`);
    }
  }
}

@Component({
  selector: 'app-content-editor-new',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, ReactiveFormsModule, TranslocoPipe],
  template: `
    <div class="mx-auto flex max-w-lg flex-col gap-6">
      <header class="flex flex-col gap-1">
        <a
          routerLink="/author/content"
          class="w-fit text-sm font-medium text-accent hover:text-accent-hover"
        >
          {{ 'contentEditor.backToMine' | transloco }}
        </a>
        <h1 class="text-2xl font-semibold tracking-tight text-ink">
          {{ 'contentEditor.newTitle' | transloco }}
        </h1>
      </header>

      @if (errorKey()) {
        <p class="rounded-card border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900">
          {{ errorKey()! | transloco }}
        </p>
      }

      <form
        class="flex flex-col gap-4 rounded-card border border-border bg-surface p-5 shadow-card"
        [formGroup]="form"
        (ngSubmit)="createDraft()"
      >
        <label class="flex flex-col gap-1.5">
          <span class="text-sm font-medium text-ink">{{
            'contentEditor.fields.categoryId' | transloco
          }}</span>
          <input
            type="text"
            class="w-full rounded-control border border-border px-3 py-2 font-mono text-sm text-ink focus:border-accent focus:outline-none"
            formControlName="categoryId"
          />
          <span class="text-xs text-faint">{{ 'contentEditor.categoryHint' | transloco }}</span>
        </label>
        <label class="flex flex-col gap-1.5">
          <span class="text-sm font-medium text-ink">{{
            'contentEditor.fields.originalLocale' | transloco
          }}</span>
          <select
            class="w-full rounded-control border border-border px-3 py-2 text-sm text-ink focus:border-accent focus:outline-none"
            formControlName="originalLocale"
          >
            @for (loc of locales; track loc) {
              <option [value]="loc">{{ 'common.languageSwitcher.' + loc | transloco }}</option>
            }
          </select>
        </label>
        <button
          type="submit"
          class="inline-flex h-9 w-fit items-center rounded-control bg-accent px-4 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-50"
          [disabled]="creating()"
        >
          {{ 'contentEditor.createDraft' | transloco }}
        </button>
      </form>
    </div>
  `,
})
export class ContentEditorNewComponent {
  private readonly router = inject(Router);
  private readonly api = inject(ContentAuthoringApiService);

  readonly locales = I18N_LOCALES;
  readonly creating = signal(false);
  readonly errorKey = signal<string | null>(null);

  readonly form = new FormGroup({
    categoryId: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
    originalLocale: new FormControl<I18nLocale>('uz', { nonNullable: true }),
  });

  async createDraft(): Promise<void> {
    if (this.form.invalid) {
      return;
    }
    this.creating.set(true);
    this.errorKey.set(null);
    try {
      const payload = createContentRequestSchema.parse({
        type: 'post',
        categoryId: this.form.controls.categoryId.value.trim(),
        originalLocale: this.form.controls.originalLocale.value,
      });
      const item = await firstValueFrom(this.api.create(payload));
      await this.router.navigate(['/author/content', item.id, 'edit']);
    } catch (error) {
      this.errorKey.set(`errors.${knowhubApiErrorCode(error)}`);
    } finally {
      this.creating.set(false);
    }
  }
}
