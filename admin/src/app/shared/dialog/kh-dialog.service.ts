import { Dialog, type DialogRef } from '@angular/cdk/dialog';
import type { ComponentType } from '@angular/cdk/portal';
import { Injectable, inject } from '@angular/core';

/** Options `KhDialogService.open` accepts — everything else about the overlay (panel/
 * backdrop class, focus handling, navigation) is fixed app-wide, see `kh-dialog.css`. */
export interface KhDialogOptions<D> {
  data?: D;
}

/**
 * Thin wrapper over CDK `Dialog` (`@angular/cdk/dialog`) pinning KnowHub admin's standard
 * dialog config in one place, per Phase 7.5 owner feedback 2026-09-13 ("create/edit forms
 * should open in a dialog/modal, not under the table"). Moving actual forms into dialogs
 * is a later task — this only builds the primitive.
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
      autoFocus: 'first-tabbable',
      restoreFocus: true,
    });
  }
}
