import { DialogRef } from '@angular/cdk/dialog';
import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';

/**
 * Standard chrome for content opened via `KhDialogService` — a title row with a close
 * button, a projected body, and a projected `[khFooter]` action row. The close button
 * always closes with no result (cancel semantics); a dialog's own save/submit action
 * lives in `[khFooter]` and closes with its own result via its own injected `DialogRef`.
 *
 * `DialogRef` is injected untyped (`DialogRef<unknown, unknown>`) — this shell doesn't
 * produce a result itself, so it never needs the host dialog's `R`/`C` generics.
 */
@Component({
  selector: 'kh-dialog-shell',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe],
  host: { class: 'flex h-full max-h-full flex-col' },
  template: `
    <div
      class="flex items-center justify-between gap-4 border-b border-[var(--kh-color-border)] px-5 py-4"
    >
      <h2 class="text-[var(--kh-text-md)] font-semibold text-[var(--kh-color-ink)]">
        {{ title() }}
      </h2>
      <button
        type="button"
        data-kh-dialog-close
        class="flex h-8 w-8 shrink-0 items-center justify-center rounded-[var(--kh-radius-control)] text-[var(--kh-color-text-2)] hover:bg-[var(--kh-color-subtle)]"
        [attr.aria-label]="'common.close' | transloco"
        (click)="dialogRef.close()"
      >
        <svg
          width="16"
          height="16"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          stroke-width="1.5"
          aria-hidden="true"
        >
          <path d="M3 3 L13 13 M13 3 L3 13"></path>
        </svg>
      </button>
    </div>
    <div class="flex-1 overflow-y-auto px-5 py-4">
      <ng-content></ng-content>
    </div>
    <div
      class="flex items-center justify-end gap-3 border-t border-[var(--kh-color-border)] px-5 py-4"
    >
      <ng-content select="[khFooter]"></ng-content>
    </div>
  `,
})
export class DialogShellComponent {
  readonly title = input.required<string>();
  protected readonly dialogRef = inject(DialogRef);
}
