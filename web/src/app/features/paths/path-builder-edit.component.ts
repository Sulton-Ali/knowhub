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

/** Status chip tint — exact hex from `DesignSystem.dc.html` § Status, mirrored per-page
 * (no shared web util exists across `author/**` feature directories yet — see task report). */
const CHIP_BASE =
  'inline-flex w-fit items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium';

const STATUS_CHIP: Record<PathAuthoringItem['status'], string> = {
  draft: `${CHIP_BASE} border-[#e4e7ec] bg-[#f1f3f6] text-[#475467]`,
  in_review: `${CHIP_BASE} border-[#fedf89] bg-[#fffaeb] text-[#b54708]`,
  published: `${CHIP_BASE} border-[#abefc6] bg-[#ecfdf3] text-[#067647]`,
  rejected: `${CHIP_BASE} border-[#fecdca] bg-[#fef3f2] text-[#b42318]`,
  archived: `${CHIP_BASE} border-[#e4e7ec] bg-[#f1f3f6] text-[#475467]`,
};
const STATUS_DOT: Partial<Record<PathAuthoringItem['status'], string>> = {
  draft: '#98a2b3',
  in_review: '#f79009',
  published: '#17b26a',
  rejected: '#f04438',
};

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
    <div class="mx-auto flex max-w-3xl flex-col gap-6">
      <header class="flex flex-col gap-1">
        <a
          routerLink="/author/paths"
          class="w-fit text-sm font-medium text-accent hover:text-accent-hover"
        >
          {{ 'pathBuilder.backToMine' | transloco }}
        </a>
        <h1 class="text-2xl font-semibold tracking-tight text-ink">
          {{ 'pathBuilder.editTitle' | transloco }}
        </h1>
      </header>

      @if (loading()) {
        <p class="text-sm text-muted">{{ 'content.loading' | transloco }}</p>
      } @else if (notFound()) {
        <p
          class="rounded-card border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900"
          data-testid="path-builder-not-found"
        >
          {{ 'pathBuilder.errors.notFound' | transloco }}
        </p>
      } @else if (path(); as current) {
        @if (errorKey()) {
          <p
            class="rounded-card border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900"
            data-testid="path-builder-edit-error"
          >
            {{ errorKey()! | transloco }}
          </p>
        }

        <span [class]="STATUS_CHIP[current.status]" data-testid="path-builder-status">
          @if (STATUS_DOT[current.status]; as dot) {
            <span class="h-1.5 w-1.5 rounded-full" [style.backgroundColor]="dot"></span>
          }
          {{ 'pathBuilder.status.' + current.status | transloco }}
        </span>

        @if (rejectionBanner(); as review) {
          <div
            class="rounded-card border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900"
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
            class="rounded-card border border-border bg-page px-3 py-2 text-sm text-muted"
            data-testid="path-builder-readonly-notice"
          >
            {{ 'pathBuilder.readOnlyNotice' | transloco: { status: statusLabel() } }}
          </p>
        }

        <section
          class="flex flex-col gap-3 rounded-card border border-border bg-surface p-5 shadow-card"
        >
          <h2 class="text-lg font-semibold text-ink">
            {{ 'pathBuilder.detailsHeading' | transloco }}
          </h2>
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
                [attr.data-testid]="'path-builder-locale-tab-' + loc"
              >
                {{ 'common.languageSwitcher.' + loc | transloco }}
              </button>
            }
          </div>
          <form class="flex flex-col gap-4" [formGroup]="detailsForm" (ngSubmit)="saveDetails()">
            <label class="flex flex-col gap-1.5">
              <span class="text-sm font-medium text-ink">{{
                'pathBuilder.fields.title' | transloco
              }}</span>
              <input
                type="text"
                class="w-full rounded-control border border-border px-3 py-2 text-sm text-ink focus:border-accent focus:outline-none"
                formControlName="title"
                data-testid="path-builder-title"
              />
            </label>
            <label class="flex flex-col gap-1.5">
              <span class="text-sm font-medium text-ink">{{
                'pathBuilder.fields.slug' | transloco
              }}</span>
              <input
                type="text"
                class="w-full rounded-control border border-border px-3 py-2 text-sm text-ink focus:border-accent focus:outline-none"
                formControlName="slug"
                data-testid="path-builder-slug"
              />
            </label>
            <label class="flex flex-col gap-1.5">
              <span class="text-sm font-medium text-ink">{{
                'pathBuilder.fields.description' | transloco
              }}</span>
              <textarea
                rows="2"
                class="w-full rounded-control border border-border px-3 py-2 text-sm text-ink focus:border-accent focus:outline-none"
                formControlName="description"
                data-testid="path-builder-description"
              ></textarea>
            </label>
            @if (isEditable()) {
              <button
                type="submit"
                class="inline-flex h-9 w-fit items-center rounded-control border border-border bg-surface px-4 text-sm font-medium text-ink shadow-card hover:border-accent disabled:opacity-50"
                [disabled]="detailsSaving() || !detailsForm.controls.title.value.trim()"
                data-testid="path-builder-save-details"
              >
                {{ 'pathBuilder.saveDetails' | transloco }}
              </button>
            }
          </form>
        </section>

        <section
          class="flex flex-col gap-3 rounded-card border border-border bg-surface p-5 shadow-card"
        >
          <h2 class="text-lg font-semibold text-ink">
            {{ 'pathBuilder.itemsHeading' | transloco }}
          </h2>

          @if (items().length === 0) {
            <p class="text-sm text-muted" data-testid="path-builder-items-empty">
              {{ 'pathBuilder.itemsEmpty' | transloco }}
            </p>
          } @else {
            <ul class="flex flex-col gap-2">
              @for (item of items(); track item.clientId; let i = $index) {
                <li
                  class="flex items-center justify-between gap-3 rounded-control border border-border px-3 py-2"
                  data-testid="path-builder-item-row"
                >
                  <div class="text-sm">
                    <span class="font-medium text-ink">{{ item.title }}</span>
                    <span class="ml-2 text-xs text-faint">{{ item.itemType }}</span>
                    @if (item.isRequired) {
                      <span class="ml-2 text-xs text-faint">{{
                        'pathBuilder.isRequired' | transloco
                      }}</span>
                    }
                  </div>
                  @if (isEditable()) {
                    <div class="flex items-center gap-2">
                      <button
                        type="button"
                        class="rounded-control border border-border px-2 py-1 text-xs text-ink disabled:opacity-30"
                        [disabled]="i === 0"
                        (click)="moveItem(i, -1)"
                        data-testid="path-builder-item-up"
                      >
                        {{ 'pathBuilder.moveUp' | transloco }}
                      </button>
                      <button
                        type="button"
                        class="rounded-control border border-border px-2 py-1 text-xs text-ink disabled:opacity-30"
                        [disabled]="i === items().length - 1"
                        (click)="moveItem(i, 1)"
                        data-testid="path-builder-item-down"
                      >
                        {{ 'pathBuilder.moveDown' | transloco }}
                      </button>
                      <button
                        type="button"
                        class="rounded-control border border-red-300 px-2 py-1 text-xs text-red-700"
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
            <div class="flex flex-wrap items-end gap-3">
              <label class="flex flex-col gap-1.5">
                <span class="text-sm font-medium text-ink">{{
                  'pathBuilder.pickerLabel' | transloco
                }}</span>
                <select
                  class="rounded-control border border-border px-3 py-2 text-sm text-ink focus:border-accent focus:outline-none"
                  [value]="pickerType()"
                  (change)="onPickerTypeChange($event)"
                  data-testid="path-builder-picker-type"
                >
                  <option value="content">{{ 'pathBuilder.pickerContentType' | transloco }}</option>
                  <option value="test">{{ 'pathBuilder.pickerTestType' | transloco }}</option>
                </select>
              </label>
              <select
                class="min-w-64 rounded-control border border-border px-3 py-2 text-sm text-ink focus:border-accent focus:outline-none"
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
                class="inline-flex h-9 items-center rounded-control bg-accent px-3 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-50"
                [disabled]="!selectedOptionId()"
                (click)="addItem()"
                data-testid="path-builder-add-item"
              >
                {{ 'pathBuilder.addItem' | transloco }}
              </button>
            </div>
            @if (pickerOptions().length === 0 && !pickerLoading()) {
              <p class="text-sm text-muted">{{ 'pathBuilder.pickerEmpty' | transloco }}</p>
            }

            <div class="flex flex-wrap items-center gap-3">
              <button
                type="button"
                class="inline-flex h-9 items-center rounded-control border border-border bg-surface px-4 text-sm font-medium text-ink shadow-card hover:border-accent disabled:opacity-50"
                [disabled]="itemsSaving()"
                (click)="saveItems()"
                data-testid="path-builder-save-items"
              >
                {{ 'pathBuilder.saveItems' | transloco }}
              </button>
              <button
                type="button"
                class="inline-flex h-9 items-center rounded-control bg-accent px-4 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-50"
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
    </div>
  `,
})
export class PathBuilderEditComponent {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly api = inject(PathsAuthoringApiService);
  private readonly contentApi = inject(ContentAuthoringApiService);
  private readonly assessmentApi = inject(AssessmentAuthoringApiService);
  private readonly transloco = inject(TranslocoService);

  readonly STATUS_CHIP = STATUS_CHIP;
  readonly STATUS_DOT = STATUS_DOT;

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
