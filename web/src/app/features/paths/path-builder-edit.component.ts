import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import type { ContentAuthoringItem, PathAuthoringItem, PathMineItem } from '@knowhub/contracts';
import { I18N_LOCALES, type I18nLocale } from '@knowhub/i18n';
import { firstValueFrom } from 'rxjs';

import { AssessmentAuthoringApiService } from '../../api/assessment-authoring-api.service';
import { ContentAuthoringApiService } from '../../api/content-authoring-api.service';
import { knowhubApiErrorCode } from '../../api/knowhub-api-error';
import { PathsAuthoringApiService } from '../../api/paths-authoring-api.service';
import {
  moveDraftItem,
  toDraftItem,
  toPutItemsRequest,
  type PathBuilderDraftItem,
} from './path-builder-items';

/** `draft`/`rejected` are the only statuses `PATCH /paths/{id}` and `PUT
 * /paths/{id}/items` accept from a teacher-owner (`PathsService#patchPath`/
 * `#loadOwnedEditablePath`) — same editable window every other authored type in this
 * codebase uses. */
const EDITABLE_STATUSES = new Set(['draft', 'rejected']);

interface PickerOption {
  id: string;
  title: string;
}

// `PathLatestReview` is not re-exported from `@knowhub/contracts`'s index (only
// `PathMineItem` is) — derived here rather than widening the package's public surface,
// same workaround `content-editor.component.spec.ts`/`assessment-test-editor.component.spec.ts`
// already use for the identical `latestReview` field on their own mine/detail schemas.
type PathLatestReview = NonNullable<PathMineItem['latestReview']>;

function primaryContentTitle(row: ContentAuthoringItem): string {
  const original = row.translations.find((tr) => tr.locale === row.originalLocale);
  return original?.title ?? row.translations[0]?.title ?? row.id;
}

/**
 * `/author/paths/:id/edit` — `docs/05-API.md` § Learning paths. Hydrates from
 * `GET /paths/mine` (P7-T21b closed the read gap this editor used to work around with a
 * `sessionStorage` cache): fetches the caller's own paths and finds the row matching
 * `:id`, the same "list, then find by id" shape `AssessmentTestEditorComponent#bootstrap`
 * already uses for tests (no `GET /tests/{id}` either). `notFound` covers the id not
 * being present on that page — same honest-degradation posture the old cache-missing
 * notice had, now backed by a real read instead of a same-tab-only guess.
 */
@Component({
  selector: 'app-path-builder-edit',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ReactiveFormsModule, RouterLink, TranslocoPipe, DatePipe],
  template: `
    <header class="mb-6">
      <a routerLink="/author/paths" class="text-sm text-slate-600 hover:underline">
        {{ 'pathBuilder.backToMine' | transloco }}
      </a>
      <h1 class="text-2xl font-semibold">{{ 'pathBuilder.editTitle' | transloco }}</h1>
    </header>

    @if (loading()) {
      <p class="text-slate-600">{{ 'content.loading' | transloco }}</p>
    } @else if (notFound()) {
      <p
        class="rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900"
        data-testid="path-builder-not-found"
      >
        {{ 'pathBuilder.errors.notFound' | transloco }}
      </p>
    } @else if (path(); as current) {
      @if (errorKey()) {
        <p
          class="mb-4 rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900"
          data-testid="path-builder-edit-error"
        >
          {{ errorKey()! | transloco }}
        </p>
      }

      <p class="mb-4 text-sm text-slate-600" data-testid="path-builder-status">
        {{ 'pathBuilder.status.' + current.status | transloco }}
      </p>

      @if (rejectionBanner(); as review) {
        <div
          class="mb-6 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900"
          data-testid="path-builder-rejection-banner"
        >
          <p class="font-semibold" data-testid="path-builder-rejection-decision">
            {{ 'pathBuilder.latestReview.decision.' + review.decision | transloco }}
          </p>
          @if (review.reason) {
            <p class="mt-1" data-testid="path-builder-rejection-reason">{{ review.reason }}</p>
          }
          <p class="mt-1 text-xs text-red-700" data-testid="path-builder-rejection-date">
            {{ review.createdAt | date: 'mediumDate' }}
          </p>
        </div>
      }

      @if (!isEditable()) {
        <p
          class="mb-6 rounded border border-slate-300 bg-slate-50 px-3 py-2 text-sm text-slate-700"
          data-testid="path-builder-readonly-notice"
        >
          {{ 'pathBuilder.readOnlyNotice' | transloco: { status: statusLabel() } }}
        </p>
      }

      <section class="mb-8 rounded-xl border border-slate-200 bg-white p-4">
        <h2 class="mb-3 text-lg font-medium">{{ 'pathBuilder.detailsHeading' | transloco }}</h2>
        <div class="mb-4 flex gap-2 border-b border-slate-200">
          @for (loc of locales; track loc) {
            <button
              type="button"
              class="border-b-2 px-3 py-2 text-sm font-medium"
              [class.border-slate-900]="activeLocale() === loc"
              [class.border-transparent]="activeLocale() !== loc"
              (click)="switchLocale(loc)"
              [attr.data-testid]="'path-builder-locale-tab-' + loc"
            >
              {{ 'common.languageSwitcher.' + loc | transloco }}
            </button>
          }
        </div>
        <form class="max-w-lg space-y-4" [formGroup]="detailsForm" (ngSubmit)="saveDetails()">
          <label class="block space-y-1">
            <span class="text-sm font-medium">{{ 'pathBuilder.fields.title' | transloco }}</span>
            <input
              type="text"
              class="w-full rounded border border-slate-300 px-3 py-2"
              formControlName="title"
              data-testid="path-builder-title"
            />
          </label>
          <label class="block space-y-1">
            <span class="text-sm font-medium">{{ 'pathBuilder.fields.slug' | transloco }}</span>
            <input
              type="text"
              class="w-full rounded border border-slate-300 px-3 py-2"
              formControlName="slug"
              data-testid="path-builder-slug"
            />
          </label>
          <label class="block space-y-1">
            <span class="text-sm font-medium">{{
              'pathBuilder.fields.description' | transloco
            }}</span>
            <textarea
              rows="2"
              class="w-full rounded border border-slate-300 px-3 py-2"
              formControlName="description"
              data-testid="path-builder-description"
            ></textarea>
          </label>
          @if (isEditable()) {
            <button
              type="submit"
              class="rounded border border-slate-300 px-4 py-2 text-sm disabled:opacity-50"
              [disabled]="detailsSaving() || !detailsForm.controls.title.value.trim()"
              data-testid="path-builder-save-details"
            >
              {{ 'pathBuilder.saveDetails' | transloco }}
            </button>
          }
        </form>
      </section>

      <section class="rounded-xl border border-slate-200 bg-white p-4">
        <h2 class="mb-3 text-lg font-medium">{{ 'pathBuilder.itemsHeading' | transloco }}</h2>

        @if (items().length === 0) {
          <p class="mb-3 text-sm text-slate-600" data-testid="path-builder-items-empty">
            {{ 'pathBuilder.itemsEmpty' | transloco }}
          </p>
        } @else {
          <ul class="mb-4 space-y-2">
            @for (item of items(); track item.clientId; let i = $index) {
              <li
                class="flex items-center justify-between gap-3 rounded border border-slate-200 px-3 py-2"
                data-testid="path-builder-item-row"
              >
                <div class="text-sm">
                  <span class="font-medium">{{ item.title }}</span>
                  <span class="ml-2 text-xs text-slate-500">{{ item.itemType }}</span>
                  @if (item.isRequired) {
                    <span class="ml-2 text-xs text-slate-500">{{
                      'pathBuilder.isRequired' | transloco
                    }}</span>
                  }
                </div>
                @if (isEditable()) {
                  <div class="flex items-center gap-2">
                    <button
                      type="button"
                      class="rounded border border-slate-300 px-2 py-1 text-xs disabled:opacity-30"
                      [disabled]="i === 0"
                      (click)="moveItem(i, -1)"
                      data-testid="path-builder-item-up"
                    >
                      {{ 'pathBuilder.moveUp' | transloco }}
                    </button>
                    <button
                      type="button"
                      class="rounded border border-slate-300 px-2 py-1 text-xs disabled:opacity-30"
                      [disabled]="i === items().length - 1"
                      (click)="moveItem(i, 1)"
                      data-testid="path-builder-item-down"
                    >
                      {{ 'pathBuilder.moveDown' | transloco }}
                    </button>
                    <button
                      type="button"
                      class="rounded border border-red-300 px-2 py-1 text-xs text-red-700"
                      (click)="removeItem(item.clientId)"
                      data-testid="path-builder-item-remove"
                    >
                      {{ 'pathBuilder.removeItem' | transloco }}
                    </button>
                  </div>
                }
              </li>
            }
          </ul>
        }

        @if (isEditable()) {
          <div class="mb-4 flex flex-wrap items-end gap-3">
            <label class="space-y-1">
              <span class="block text-sm font-medium">{{
                'pathBuilder.pickerLabel' | transloco
              }}</span>
              <select
                class="rounded border border-slate-300 px-3 py-2 text-sm"
                [value]="pickerType()"
                (change)="onPickerTypeChange($event)"
                data-testid="path-builder-picker-type"
              >
                <option value="content">{{ 'pathBuilder.pickerContentType' | transloco }}</option>
                <option value="test">{{ 'pathBuilder.pickerTestType' | transloco }}</option>
              </select>
            </label>
            <select
              class="min-w-64 rounded border border-slate-300 px-3 py-2 text-sm"
              [value]="selectedOptionId()"
              (change)="onOptionChange($event)"
              data-testid="path-builder-picker-option"
            >
              @for (opt of pickerOptions(); track opt.id) {
                <option [value]="opt.id">{{ opt.title }}</option>
              }
            </select>
            <button
              type="button"
              class="rounded bg-slate-900 px-3 py-2 text-sm text-white disabled:opacity-50"
              [disabled]="!selectedOptionId()"
              (click)="addItem()"
              data-testid="path-builder-add-item"
            >
              {{ 'pathBuilder.addItem' | transloco }}
            </button>
          </div>
          @if (pickerOptions().length === 0 && !pickerLoading()) {
            <p class="mb-4 text-sm text-slate-600">{{ 'pathBuilder.pickerEmpty' | transloco }}</p>
          }

          <div class="flex flex-wrap items-center gap-3">
            <button
              type="button"
              class="rounded border border-slate-300 px-4 py-2 text-sm disabled:opacity-50"
              [disabled]="itemsSaving()"
              (click)="saveItems()"
              data-testid="path-builder-save-items"
            >
              {{ 'pathBuilder.saveItems' | transloco }}
            </button>
            <button
              type="button"
              class="rounded bg-slate-900 px-4 py-2 text-sm text-white disabled:opacity-50"
              [disabled]="submitting()"
              (click)="submitForReview()"
              data-testid="path-builder-submit"
            >
              {{ 'pathBuilder.submit' | transloco }}
            </button>
          </div>
        }
      </section>
    }
  `,
})
export class PathBuilderEditComponent {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly api = inject(PathsAuthoringApiService);
  private readonly contentApi = inject(ContentAuthoringApiService);
  private readonly assessmentApi = inject(AssessmentAuthoringApiService);
  private readonly transloco = inject(TranslocoService);

  readonly locales = I18N_LOCALES;

  readonly path = signal<PathAuthoringItem | null>(null);
  readonly latestReview = signal<PathLatestReview | null>(null);
  readonly items = signal<PathBuilderDraftItem[]>([]);
  readonly loading = signal(true);
  readonly notFound = signal(false);
  readonly activeLocale = signal<I18nLocale>('uz');
  readonly errorKey = signal<string | null>(null);

  readonly detailsSaving = signal(false);
  readonly itemsSaving = signal(false);
  readonly submitting = signal(false);

  readonly pickerType = signal<'content' | 'test'>('content');
  readonly pickerLoading = signal(false);
  readonly contentOptions = signal<PickerOption[]>([]);
  readonly testOptions = signal<PickerOption[]>([]);
  readonly selectedOptionId = signal('');

  readonly pickerOptions = computed(() =>
    this.pickerType() === 'content' ? this.contentOptions() : this.testOptions(),
  );

  readonly isEditable = computed(() => {
    const status = this.path()?.status;
    return status !== undefined && EDITABLE_STATUSES.has(status);
  });

  readonly statusLabel = computed(() => {
    const status = this.path()?.status;
    return status ? this.transloco.translate(`pathBuilder.status.${status}`) : '';
  });

  /**
   * Gated on `status === 'rejected'`, not on `latestReview` alone — same posture
   * `ContentEditorComponent#rejectionBanner` documents: the server invariant that
   * `status === 'rejected'` implies `latestReview` is that same decision means this never
   * shows a stale `approved` review once the path has moved on. Once the teacher's first
   * edit reopens the path (`rejected --> draft`, mirrored locally in `saveItems`/read
   * directly off the `PATCH` response in `saveDetails`), the banner drops with it.
   */
  readonly rejectionBanner = computed(() => {
    const current = this.path();
    const review = this.latestReview();
    if (!current || current.status !== 'rejected' || !review) {
      return null;
    }
    return review;
  });

  readonly detailsForm = new FormGroup({
    title: new FormControl('', { nonNullable: true }),
    slug: new FormControl('', { nonNullable: true }),
    description: new FormControl('', { nonNullable: true }),
  });

  private pathId = '';

  constructor() {
    void this.bootstrap();
  }

  private async bootstrap(): Promise<void> {
    const id = this.route.snapshot.paramMap.get('id');
    if (!id) {
      await this.router.navigate(['/author/paths/new']);
      return;
    }
    this.pathId = id;

    try {
      // Same "list, then find by id" shape `AssessmentTestEditorComponent#bootstrap`
      // already uses for tests — `GET /paths/mine` has no single-id read either. A
      // fixed `limit: 100` (no pagination walk) means a teacher with more than 100
      // paths can hit a false `notFound` here for an id that genuinely exists on a
      // later page — same accepted limitation `AssessmentTestEditorComponent#bootstrap`
      // carries for its own `listTests({ limit: 100 })`, not fixed by this task.
      const page = await firstValueFrom(this.api.listMine({ limit: 100 }));
      const found = page.data.find((row) => row.id === id);
      if (!found) {
        this.notFound.set(true);
        return;
      }
      this.path.set(found);
      this.latestReview.set(found.latestReview);
      this.items.set(found.items.map(toDraftItem));
      const firstLocale = found.translations[0]?.locale ?? 'uz';
      this.activeLocale.set(firstLocale);
      this.applyLocaleForm();
      void this.loadPickerOptions();
    } catch (error: unknown) {
      this.errorKey.set(`errors.${knowhubApiErrorCode(error)}`);
    } finally {
      this.loading.set(false);
    }
  }

  private applyLocaleForm(): void {
    const translation = this.path()?.translations.find((tr) => tr.locale === this.activeLocale());
    this.detailsForm.setValue(
      {
        title: translation?.title ?? '',
        slug: translation?.slug ?? '',
        description: translation?.description ?? '',
      },
      { emitEvent: false },
    );
  }

  switchLocale(next: I18nLocale): void {
    if (next === this.activeLocale()) {
      return;
    }
    this.activeLocale.set(next);
    this.applyLocaleForm();
  }

  async saveDetails(): Promise<void> {
    if (!this.pathId || !this.isEditable()) {
      return;
    }
    const raw = this.detailsForm.getRawValue();
    const title = raw.title.trim();
    if (!title) {
      return;
    }
    this.detailsSaving.set(true);
    this.errorKey.set(null);
    try {
      const updated = await firstValueFrom(
        this.api.patch(this.pathId, {
          translations: [
            {
              locale: this.activeLocale(),
              title,
              slug: raw.slug.trim() || undefined,
              description: raw.description.trim() || null,
            },
          ],
        }),
      );
      this.path.set(updated);
    } catch (error: unknown) {
      this.errorKey.set(`errors.${knowhubApiErrorCode(error)}`);
    } finally {
      this.detailsSaving.set(false);
    }
  }

  onPickerTypeChange(event: Event): void {
    const select = event.target as HTMLSelectElement;
    this.pickerType.set(select.value === 'test' ? 'test' : 'content');
    this.selectedOptionId.set('');
  }

  onOptionChange(event: Event): void {
    const select = event.target as HTMLSelectElement;
    this.selectedOptionId.set(select.value);
  }

  private async loadPickerOptions(): Promise<void> {
    this.pickerLoading.set(true);
    try {
      const [contentPage, testsPage] = await Promise.all([
        firstValueFrom(this.contentApi.listMine({ limit: 100 })),
        firstValueFrom(this.assessmentApi.listTests({ limit: 100 })),
      ]);
      this.contentOptions.set(
        contentPage.data
          .filter((row) => row.status === 'published')
          .map((row) => ({ id: row.id, title: primaryContentTitle(row) })),
      );
      this.testOptions.set(
        testsPage.data
          .filter((row) => row.status === 'published')
          .map((row) => ({ id: row.id, title: row.translations[0]?.title ?? row.id })),
      );
    } catch (error: unknown) {
      this.errorKey.set(`errors.${knowhubApiErrorCode(error)}`);
    } finally {
      this.pickerLoading.set(false);
    }
  }

  addItem(): void {
    if (!this.isEditable()) {
      return;
    }
    const optionId = this.selectedOptionId();
    const option = this.pickerOptions().find((opt) => opt.id === optionId);
    if (!option) {
      return;
    }
    const draft: PathBuilderDraftItem =
      this.pickerType() === 'content'
        ? {
            clientId: crypto.randomUUID(),
            itemType: 'content',
            contentId: option.id,
            isRequired: true,
            title: option.title,
          }
        : {
            clientId: crypto.randomUUID(),
            itemType: 'test',
            testId: option.id,
            isRequired: true,
            title: option.title,
          };
    this.items.update((current) => [...current, draft]);
  }

  removeItem(clientId: string): void {
    if (!this.isEditable()) {
      return;
    }
    this.items.update((current) => current.filter((item) => item.clientId !== clientId));
  }

  moveItem(index: number, direction: -1 | 1): void {
    if (!this.isEditable()) {
      return;
    }
    this.items.update((current) => moveDraftItem(current, index, direction));
  }

  async saveItems(): Promise<void> {
    if (!this.pathId || !this.isEditable()) {
      return;
    }
    this.itemsSaving.set(true);
    this.errorKey.set(null);
    try {
      const response = await firstValueFrom(
        this.api.replaceItems(this.pathId, toPutItemsRequest(this.items())),
      );
      this.items.set(response.items.map(toDraftItem));
      // `PUT /paths/{id}/items`'s response carries no `status` field
      // (`pathItemsResponseSchema`) to read the server's own `rejected --> draft` reopen
      // back from (`PathsService#replaceItems`, docs/05-API.md) — mirrored locally so the
      // submit button and editability gates reflect the real post-write state.
      const current = this.path();
      if (current && current.status === 'rejected') {
        this.path.set({ ...current, status: 'draft' });
      }
    } catch (error: unknown) {
      this.errorKey.set(`errors.${knowhubApiErrorCode(error)}`);
    } finally {
      this.itemsSaving.set(false);
    }
  }

  async submitForReview(): Promise<void> {
    const status = this.path()?.status;
    if (!this.pathId || (status !== 'draft' && status !== 'rejected')) {
      return;
    }
    this.submitting.set(true);
    this.errorKey.set(null);
    try {
      const updated = await firstValueFrom(this.api.submit(this.pathId));
      this.path.set(updated);
    } catch (error: unknown) {
      this.errorKey.set(`errors.${knowhubApiErrorCode(error)}`);
    } finally {
      this.submitting.set(false);
    }
  }
}
