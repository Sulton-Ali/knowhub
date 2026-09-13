import { Dialog, type AutoFocusTarget, type DialogRef } from '@angular/cdk/dialog';
import type { ComponentType } from '@angular/cdk/portal';
import { Injectable, inject } from '@angular/core';

/** Options `KhDialogService.open` accepts — everything else about the overlay (panel/
 * backdrop class, modality, focus restoration, navigation) is fixed app-wide, see
 * `kh-dialog.css`. `disableClose`/`autoFocus` override the KnowHub defaults (closable,
 * `'first-tabbable'`) for dialogs that need different behaviour (e.g. a form dialog with
 * unsaved-changes confirmation, or one that wants to focus a specific field first). */
export interface KhDialogOptions<D> {
  data?: D;
  disableClose?: boolean;
  autoFocus?: AutoFocusTarget | string;
}

/**
 * Thin wrapper over CDK `Dialog` (`@angular/cdk/dialog`) pinning KnowHub admin's standard
 * dialog config in one place, per Phase 7.5 owner feedback 2026-09-13 ("create/edit forms
 * should open in a dialog/modal, not under the table"). Moving actual forms into dialogs
 * is a later task — this only builds the primitive.
 *
 * `ariaModal: true` marks the overlay as a modal dialog for assistive tech (WAI-ARIA
 * dialog pattern) — its `aria-labelledby` counterpart is wired by `DialogShellComponent`,
 * not here, since the labelling element's id only exists once the dialog's own content
 * component renders.
 *
 * `closeOnNavigation: true` so an admin navigating away (e.g. back/forward) never leaves
 * a stale dialog open; `autoFocus: 'first-tabbable'` / `restoreFocus: true` are CDK's
 * accessible defaults for a form dialog, matching the WAI-ARIA dialog pattern.
 */
@Injectable({ providedIn: 'root' })
export class KhDialogService {
  private readonly dialog = inject(Dialog);

  open<T, D = unknown, R = unknown>(
    component: ComponentType<T>,
    options?: KhDialogOptions<D>,
  ): DialogRef<R, T> {
    return this.dialog.open<R, D, T>(component, {
      data: options?.data ?? null,
      panelClass: 'kh-dialog-panel',
      backdropClass: 'kh-dialog-backdrop',
      closeOnNavigation: true,
      ariaModal: true,
      autoFocus: options?.autoFocus ?? 'first-tabbable',
      restoreFocus: true,
      disableClose: options?.disableClose ?? false,
    });
  }
}
