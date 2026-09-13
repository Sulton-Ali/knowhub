import { _IdGenerator } from '@angular/cdk/a11y';
import { DialogRef } from '@angular/cdk/dialog';
import {
  ChangeDetectionStrategy,
  Component,
  Directive,
  type OnDestroy,
  afterNextRender,
  contentChild,
  inject,
  input,
} from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';

/**
 * Marker for `kh-dialog-shell`'s footer action row — apply directly to the footer's
 * projected content (e.g. `<button khFooter>Save</button>`). A component that projects a
 * footer into `kh-dialog-shell` MUST import this directive alongside
 * `DialogShellComponent`: content projection itself only needs the `khFooter` attribute
 * to match `<ng-content select="[khFooter]">`, but the shell also needs this directive
 * INSTANTIATED on that element (via `contentChild`) to know a footer was actually
 * provided and render the footer row at all — without the import, `khFooter` is an inert
 * attribute and the footer row never renders.
 */
@Directive({ selector: '[khFooter]' })
export class KhDialogFooterDirective {}

/**
 * Loosely-typed view of `CdkDialogContainer`'s private aria-labelledby registration API.
 * `Dialog.open`'s own `ariaLabelledBy` config option is set too early — before this
 * shell's `<h2>` id exists — to use instead, so this registers the id the same way
 * `@angular/material`'s `MatDialogTitle` directive does: via `DialogRef.containerInstance`,
 * optional-chained, since `DialogContainer`'s public type doesn't declare these methods.
 */
interface AriaLabelledByRegistry {
  _addAriaLabelledBy?(id: string): void;
  _removeAriaLabelledBy?(id: string): void;
}

/**
 * Standard chrome for content opened via `KhDialogService` — a title row with a close
 * button, a projected body, and a projected `[khFooter]` action row (rendered only when
 * footer content is actually projected, see `KhDialogFooterDirective`). The close button
 * always closes with no result (cancel semantics); a dialog's own save/submit action
 * lives in `[khFooter]` and closes with its own result via its own injected `DialogRef`.
 *
 * Registers this shell's `<h2>` id as the dialog's `aria-labelledby`
 * (`KhDialogService.open` sets the matching `ariaModal: true`).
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
      <h2 [id]="titleId" class="text-[var(--kh-text-md)] font-semibold text-[var(--kh-color-ink)]">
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
    @if (footerContent()) {
      <div
        data-kh-dialog-footer
        class="flex items-center justify-end gap-3 border-t border-[var(--kh-color-border)] px-5 py-4"
      >
        <ng-content select="[khFooter]"></ng-content>
      </div>
    }
  `,
})
export class DialogShellComponent implements OnDestroy {
  readonly title = input.required<string>();
  protected readonly dialogRef = inject(DialogRef);
  protected readonly titleId = inject(_IdGenerator).getId('kh-dialog-title-');
  protected readonly footerContent = contentChild(KhDialogFooterDirective);

  constructor() {
    // `afterNextRender` (not `ngOnInit`) — registering the id during `ngOnInit` mutates
    // the container's already-checked `_ariaLabelledByQueue` inside the SAME change
    // detection round, which throws `NG0100` in dev mode even though the eventual DOM is
    // correct. `afterNextRender` runs once the view has committed, outside that round.
    afterNextRender(() => {
      (this.dialogRef.containerInstance as AriaLabelledByRegistry)._addAriaLabelledBy?.(
        this.titleId,
      );
    });
  }

  ngOnDestroy(): void {
    (this.dialogRef.containerInstance as AriaLabelledByRegistry)._removeAriaLabelledBy?.(
      this.titleId,
    );
  }
}
