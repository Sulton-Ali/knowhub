import { DialogRef } from '@angular/cdk/dialog';
import {
  ChangeDetectionStrategy,
  Component,
  Directive,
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
 * Standard chrome for content opened via `KhDialogService` — a title row with a close
 * button, a projected body, and a projected `[khFooter]` action row (rendered only when
 * footer content is actually projected, see `KhDialogFooterDirective`). The close button
 * closes with no result (cancel semantics) unless `closeDisabled` is true, in which case
 * it is inert — a consumer sets that while a save/delete is in flight, so closing mid-save
 * can't abort the request client-side while the server may still apply the change. A
 * dialog's own save/submit action lives in `[khFooter]` and closes with its own result via
 * its own injected `DialogRef`.
 *
 * The `<h2>`'s `id` is bound to `dialogRef.config.ariaLabelledBy` — `KhDialogService.open`
 * generates that id and hands it to CDK as the dialog's `aria-labelledby` up front, so
 * this only needs to read the public `DialogRef.config`, no private container reach-in.
 *
 * `DialogRef` is injected untyped (`DialogRef<unknown, unknown>`) — this shell doesn't
 * produce a result itself, so it never needs the host dialog's `R`/`C` generics.
 *
 * The body (`[data-kh-dialog-body]`) is the only part that scrolls — header and footer
 * stay put. It is the last link in a flex-shrink chain that starts at `.kh-dialog-panel`'s
 * own capped height (`kh-dialog.css`, global — see that file's comment for the full
 * chain): this host is a flex column with `min-height: 0` so it can shrink to whatever
 * `cdk-dialog-container` leaves it, and the body itself is `flex-1 min-h-0 overflow-y-auto`
 * so it takes the space left after the header/footer's natural size and scrolls the rest.
 *
 * `h-full` (height: 100%) on the host looks redundant with that shrink chain, but it is
 * NOT: above the 640px breakpoint, `.kh-dialog-panel` only sets `max-height` (never
 * `height`), so `cdk-dialog-container`'s own `height: 100%` stays indefinite and `h-full`
 * here resolves to nothing (inert) — the shrink chain alone caps and scrolls it. Below
 * 640px, `.kh-dialog-panel` sets an explicit `height: 100dvh` (`kh-dialog.css`'s
 * near-full-screen rule), which makes `cdk-dialog-container`'s `height: 100%` a real,
 * definite value — and WITHOUT `h-full` here, this host has no `flex-grow` and no height
 * of its own, so it only hugs its content instead of filling that definite space, leaving
 * the footer floating mid-sheet over blank space. `h-full` is what makes it fill the full
 * mobile sheet in that case.
 */
@Component({
  selector: 'kh-dialog-shell',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe],
  host: { class: 'flex h-full min-h-0 flex-col' },
  template: `
    <div
      class="flex items-center justify-between gap-4 border-b border-[var(--kh-color-border)] px-5 py-4"
    >
      <h2
        [id]="dialogRef.config.ariaLabelledBy"
        class="text-[var(--kh-text-md)] font-semibold text-[var(--kh-color-ink)]"
      >
        {{ heading() }}
      </h2>
      <button
        type="button"
        data-kh-dialog-close
        class="flex h-8 w-8 shrink-0 items-center justify-center rounded-[var(--kh-radius-control)] text-[var(--kh-color-text-2)] hover:bg-[var(--kh-color-subtle)] disabled:cursor-not-allowed disabled:opacity-60"
        [attr.aria-label]="'common.close' | transloco"
        [disabled]="closeDisabled()"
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
    <div data-kh-dialog-body class="min-h-0 flex-1 overflow-y-auto px-5 py-4">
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
export class DialogShellComponent {
  readonly heading = input.required<string>();
  /** Disables the close (X) button — set by a consumer while a save/delete request is in
   * flight, so closing mid-save can't destroy the component and abort the HTTP request
   * client-side while the server may still apply the change. Mirrors the disabled styling
   * consumers already apply to their own Cancel/Save/Delete footer buttons. */
  readonly closeDisabled = input(false);
  protected readonly dialogRef = inject(DialogRef);
  protected readonly footerContent = contentChild(KhDialogFooterDirective);
}
