import { ChangeDetectionStrategy, Component, inject, input, signal } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { TranslocoPipe } from '@jsverse/transloco';
import type { ModerationTargetType } from '@knowhub/contracts';
import { firstValueFrom } from 'rxjs';

import { knowhubApiErrorCode } from '../../api/knowhub-api-error';
import { ReportsApiService } from '../../api/reports-api.service';
import { AuthSessionService } from '../../auth/auth-session.service';

/**
 * "Report" affordance for a public detail page (P7-T23 — `docs/05-API.md` § Moderation,
 * `POST /reports`). Embedded on any page for a reportable target — the contract's
 * `content | library_item | test | path` union (`packages/contracts/src/reports.ts`) —
 * that also has a public web detail page: today that is content (`ContentReaderComponent`)
 * and library (`LibraryDetailComponent`) only. `test` and `path` have no public detail
 * page to embed this on yet (a test's only public route auto-starts an attempt and
 * redirects, `AttemptStartComponent`; a path has no public route at all), so they are not
 * wired up — nothing to change here if one is added later, just embed this component on
 * that page too.
 *
 * Session-gated like `NotificationBellComponent`: renders nothing signed out (`POST
 * /reports` requires `@Auth()`, `backend/src/reports/reports.controller.ts`) — no dialog
 * precedent exists in `web/` (checked), so this uses an inline expandable form instead,
 * the same shape `TeacherApplicationComponent`'s `showForm` uses for its own signed-in-only
 * form, armed by a single "Report" trigger button rather than shown open by default.
 *
 * `reason` is required, mirroring `createReportRequestSchema`'s `min(1)`; `details` is
 * optional and only sent when non-blank after trimming, so a whitespace-only entry is
 * treated as "not provided" rather than posted as an empty string (which `min(1)` would
 * reject server-side anyway). No client-side duplicate check: the API allows filing more
 * than once against the same target (`reports.service.ts` — no unique index), so this
 * never blocks a resubmit.
 */
@Component({
  selector: 'app-report-button',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ReactiveFormsModule, TranslocoPipe],
  template: `
    @if (session()) {
      @if (submitted()) {
        <p
          class="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900"
          data-testid="report-button-success"
        >
          {{ 'reportForm.success' | transloco }}
        </p>
      } @else if (!expanded()) {
        <button
          type="button"
          class="text-sm font-medium text-slate-600 hover:text-slate-900 hover:underline"
          data-testid="report-button-trigger"
          (click)="expand()"
        >
          {{ 'reportForm.trigger' | transloco }}
        </button>
      } @else {
        <form
          class="max-w-md space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-4"
          [formGroup]="form"
          (ngSubmit)="submit()"
          data-testid="report-button-form"
        >
          <label class="block space-y-1">
            <span class="text-sm font-medium">{{ 'reportForm.reasonLabel' | transloco }}</span>
            <textarea
              rows="2"
              class="w-full rounded border border-slate-300 px-3 py-2 text-sm"
              formControlName="reason"
              data-testid="report-button-reason"
            ></textarea>
          </label>
          <label class="block space-y-1">
            <span class="text-sm font-medium">{{ 'reportForm.detailsLabel' | transloco }}</span>
            <textarea
              rows="2"
              class="w-full rounded border border-slate-300 px-3 py-2 text-sm"
              formControlName="details"
              data-testid="report-button-details"
            ></textarea>
          </label>

          @if (submitErrorCode()) {
            <p
              class="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900"
              data-testid="report-button-error"
            >
              {{ 'errors.' + submitErrorCode() | transloco }}
            </p>
          }

          <div class="flex items-center gap-3">
            <button
              type="submit"
              class="rounded bg-slate-900 px-3 py-1.5 text-sm text-white disabled:opacity-50"
              [disabled]="!canSubmit()"
              data-testid="report-button-submit"
            >
              @if (submitting()) {
                {{ 'reportForm.submitting' | transloco }}
              } @else {
                {{ 'reportForm.submit' | transloco }}
              }
            </button>
            <button
              type="button"
              class="text-sm text-slate-600 hover:underline"
              data-testid="report-button-cancel"
              [disabled]="submitting()"
              (click)="cancel()"
            >
              {{ 'reportForm.cancel' | transloco }}
            </button>
          </div>
        </form>
      }
    }
  `,
})
export class ReportButtonComponent {
  private readonly auth = inject(AuthSessionService);
  private readonly api = inject(ReportsApiService);

  readonly targetType = input.required<ModerationTargetType>();
  readonly targetId = input.required<string>();

  readonly session = this.auth.session;

  readonly expanded = signal(false);
  readonly submitted = signal(false);
  readonly submitting = signal(false);
  readonly submitErrorCode = signal<string | null>(null);

  readonly form = new FormGroup({
    reason: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
    details: new FormControl('', { nonNullable: true }),
  });

  /**
   * A plain method, not `computed()` — same reasoning as
   * `TeacherApplicationComponent#canSubmit`: `this.form.valid` is a mutable `FormGroup`
   * getter, not a signal, so a `computed()` here would not re-run when it changes.
   */
  canSubmit(): boolean {
    return this.form.controls.reason.value.trim().length > 0 && !this.submitting();
  }

  expand(): void {
    this.expanded.set(true);
  }

  cancel(): void {
    this.form.reset({ reason: '', details: '' });
    this.submitErrorCode.set(null);
    this.expanded.set(false);
  }

  async submit(): Promise<void> {
    if (!this.canSubmit()) {
      return;
    }
    this.submitting.set(true);
    this.submitErrorCode.set(null);
    const reason = this.form.controls.reason.value.trim();
    const details = this.form.controls.details.value.trim();
    try {
      await firstValueFrom(
        this.api.file({
          targetType: this.targetType(),
          targetId: this.targetId(),
          reason,
          ...(details.length > 0 ? { details } : {}),
        }),
      );
      this.submitted.set(true);
      this.expanded.set(false);
    } catch (error: unknown) {
      this.submitErrorCode.set(knowhubApiErrorCode(error));
    } finally {
      this.submitting.set(false);
    }
  }
}
