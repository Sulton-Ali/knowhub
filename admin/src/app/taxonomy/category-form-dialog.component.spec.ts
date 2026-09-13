import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { HttpErrorResponse } from '@angular/common/http';
import { ApplicationInitStatus, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { AdminCategoryRow, CategoryTreeNode } from '@knowhub/contracts';
import { Subject, of, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';

import { provideKnowhubI18n } from '../i18n/provide-knowhub-i18n';
import {
  CategoryFormDialogComponent,
  type CategoryFormDialogData,
  type CategoryFormDialogResult,
} from './category-form-dialog.component';
import { TaxonomyApiService } from './taxonomy-api.service';

/** `ru` deliberately absent — same "partially translated" shape
 * `CategoriesAdminComponent`'s own fixtures use, proving a missing locale prefills
 * EMPTY rather than borrowing another locale's text. */
const ROW: AdminCategoryRow = {
  id: '0192b2e0-0000-7000-8000-0000000000d1',
  parentId: '0192b2e0-0000-7000-8000-0000000000d0',
  slug: 'science',
  depth: 1,
  sortOrder: 3,
  icon: 'flask',
  isActive: true,
  translations: {
    uz: { name: 'Fan', description: null },
    en: { name: 'Science', description: 'About science' },
  },
};

const CATEGORY_TREE_NODE: CategoryTreeNode = {
  id: ROW.id,
  slug: ROW.slug,
  depth: ROW.depth,
  sortOrder: ROW.sortOrder,
  icon: ROW.icon,
  isActive: ROW.isActive,
  name: 'Fan',
  description: null,
  children: [],
};

const PARENT_OPTIONS = [{ id: '0192b2e0-0000-7000-8000-0000000000d0', label: 'Root' }];

/** `close` is the only real behaviour under test; `config.ariaLabelledBy` is a minimal
 * stub so `DialogShellComponent`'s `<h2 [id]="dialogRef.config.ariaLabelledBy">` binding
 * has something to read — a bare `{ close }` fake makes that binding throw since it
 * always dereferences `dialogRef.config`. */
function fakeDialogRef(): DialogRef<CategoryFormDialogResult> {
  return {
    close: vi.fn(),
    config: { ariaLabelledBy: 'kh-dialog-title-test' },
  } as unknown as DialogRef<CategoryFormDialogResult>;
}

async function setup(data: CategoryFormDialogData, api: Partial<TaxonomyApiService>) {
  const dialogRef = fakeDialogRef();
  await TestBed.configureTestingModule({
    imports: [CategoryFormDialogComponent],
    providers: [
      provideZonelessChangeDetection(),
      ...provideKnowhubI18n(),
      { provide: DIALOG_DATA, useValue: data },
      { provide: DialogRef, useValue: dialogRef },
      { provide: TaxonomyApiService, useValue: api },
    ],
  }).compileComponents();
  await TestBed.inject(ApplicationInitStatus).donePromise;
  const fixture = TestBed.createComponent(CategoryFormDialogComponent);
  fixture.detectChanges();
  return { fixture, dialogRef };
}

describe('CategoryFormDialogComponent', () => {
  it('renders fields from data in edit mode, leaving the untranslated locale (ru) empty', async () => {
    const { fixture } = await setup(
      { mode: 'edit', row: ROW, parentId: ROW.parentId, parentOptions: PARENT_OPTIONS },
      {},
    );

    const form = fixture.componentInstance.form;
    expect(form.controls.slug.value).toBe('science');
    expect(form.controls.parentId.value).toBe(ROW.parentId);
    expect(form.controls.sortOrder.value).toBe(3);
    expect(form.controls.icon.value).toBe('flask');
    expect(form.controls.isActive.value).toBe(true);
    expect(fixture.componentInstance.translationGroup('uz').controls.name.value).toBe('Fan');
    expect(fixture.componentInstance.translationGroup('en').controls.name.value).toBe('Science');
    expect(fixture.componentInstance.translationGroup('en').controls.description.value).toBe(
      'About science',
    );
    expect(fixture.componentInstance.translationGroup('ru').controls.name.value).toBe('');
    expect(fixture.componentInstance.translationGroup('ru').controls.description.value).toBe('');
  });

  it('Save calls patchCategory with the expected body — including the parentId carried in via data — and closes with true', async () => {
    const patchCategory = vi.fn(() => of(CATEGORY_TREE_NODE));
    const { fixture, dialogRef } = await setup(
      { mode: 'edit', row: ROW, parentId: ROW.parentId, parentOptions: PARENT_OPTIONS },
      { patchCategory },
    );

    fixture.componentInstance.form.controls.sortOrder.setValue(9);
    fixture.componentInstance.submit();

    await vi.waitFor(() => expect(patchCategory).toHaveBeenCalledTimes(1));
    expect(patchCategory).toHaveBeenCalledWith(
      ROW.id,
      {
        parentId: ROW.parentId,
        slug: 'science',
        sortOrder: 9,
        icon: 'flask',
        isActive: true,
        translations: {
          uz: { name: 'Fan' },
          en: { name: 'Science', description: 'About science' },
        },
      },
      'uz',
    );
    await vi.waitFor(() => expect(dialogRef.close).toHaveBeenCalledWith(true));
  });

  it('Save in create mode sends the parentId carried in via data — guards against a create dropping it', async () => {
    const createCategory = vi.fn(() => of(CATEGORY_TREE_NODE));
    const parentId = '0192b2e0-0000-7000-8000-0000000000d0';
    const { fixture } = await setup(
      { mode: 'create', parentId, parentOptions: PARENT_OPTIONS },
      { createCategory },
    );

    fixture.componentInstance.form.controls.slug.setValue('physics');

    fixture.componentInstance.submit();

    await vi.waitFor(() => expect(createCategory).toHaveBeenCalledTimes(1));
    expect(createCategory).toHaveBeenCalledWith(
      expect.objectContaining({ parentId, slug: 'physics' }),
      'uz',
    );
  });

  it('Save surfaces a translated error and does not close the dialog', async () => {
    const patchCategory = vi.fn(() =>
      throwError(
        () => new HttpErrorResponse({ status: 409, error: { error: { code: 'SLUG_TAKEN' } } }),
      ),
    );
    const { fixture, dialogRef } = await setup(
      { mode: 'edit', row: ROW, parentId: ROW.parentId, parentOptions: PARENT_OPTIONS },
      { patchCategory },
    );

    fixture.componentInstance.submit();

    await vi.waitFor(() =>
      expect(fixture.componentInstance.formErrorKey()).toBe('errors.SLUG_TAKEN'),
    );
    expect(dialogRef.close).not.toHaveBeenCalled();
  });

  it('clicking the real Save button submits the form via its form= association and calls the API', async () => {
    // Every other Save-path spec calls `submit()` directly, which never exercises the
    // footer button's `form="category-form-dialog-form"` attribute — the one thing that
    // actually wires it to the `<form>` it lives outside of (`[khFooter]` is a sibling of
    // `<form>`, not a descendant). Deleting that attribute leaves this test as the only
    // one that fails.
    const patchCategory = vi.fn(() => of(CATEGORY_TREE_NODE));
    const { fixture, dialogRef } = await setup(
      { mode: 'edit', row: ROW, parentId: ROW.parentId, parentOptions: PARENT_OPTIONS },
      { patchCategory },
    );

    const root: HTMLElement = fixture.nativeElement;
    const saveButton = root.querySelector<HTMLButtonElement>('[data-kh-category-save]');
    expect(saveButton?.getAttribute('form')).toBe('category-form-dialog-form');

    saveButton?.click();

    await vi.waitFor(() => expect(patchCategory).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(dialogRef.close).toHaveBeenCalledWith(true));
  });

  it('shows a "Delete category" heading when opened pre-armed for delete, not "Edit category"', async () => {
    const { fixture } = await setup(
      {
        mode: 'edit',
        row: ROW,
        parentId: ROW.parentId,
        parentOptions: PARENT_OPTIONS,
        armDelete: true,
      },
      {},
    );

    await vi.waitFor(() =>
      expect(fixture.nativeElement.querySelector('h2')?.textContent?.trim()).toBe(
        'Kategoriyani oʻchirish',
      ),
    );
  });

  it('Cancel closes without calling the API', async () => {
    const createCategory = vi.fn(() => of(CATEGORY_TREE_NODE));
    const patchCategory = vi.fn(() => of(CATEGORY_TREE_NODE));
    const { fixture, dialogRef } = await setup(
      { mode: 'create', parentId: null, parentOptions: PARENT_OPTIONS },
      { createCategory, patchCategory },
    );

    const root: HTMLElement = fixture.nativeElement;
    root.querySelector<HTMLButtonElement>('[data-kh-category-cancel]')?.click();

    expect(createCategory).not.toHaveBeenCalled();
    expect(patchCategory).not.toHaveBeenCalled();
    expect(dialogRef.close).toHaveBeenCalledWith();
  });

  it('validation blocks submit when the required slug is empty — the API is never called', async () => {
    const createCategory = vi.fn(() => of(CATEGORY_TREE_NODE));
    const { fixture } = await setup(
      { mode: 'create', parentId: null, parentOptions: PARENT_OPTIONS },
      { createCategory },
    );

    fixture.componentInstance.form.controls.slug.setValue('');
    fixture.componentInstance.submit();

    expect(createCategory).not.toHaveBeenCalled();
    expect(fixture.componentInstance.form.controls.slug.touched).toBe(true);
    expect(fixture.componentInstance.submitting()).toBe(false);
  });

  it('opens pre-armed for delete when data.armDelete is true, and clicking Confirm deletes then closes with true', async () => {
    const deleteCategory = vi.fn(() => of(undefined));
    const { fixture, dialogRef } = await setup(
      {
        mode: 'edit',
        row: ROW,
        parentId: ROW.parentId,
        parentOptions: PARENT_OPTIONS,
        armDelete: true,
      },
      { deleteCategory },
    );

    const root: HTMLElement = fixture.nativeElement;
    expect(root.querySelector('[data-kh-category-delete-arm]')).toBeNull();
    expect(root.querySelector('[data-kh-category-delete-confirm]')).not.toBeNull();

    root.querySelector<HTMLButtonElement>('[data-kh-category-delete-confirm]')?.click();

    await vi.waitFor(() => expect(deleteCategory).toHaveBeenCalledWith(ROW.id));
    await vi.waitFor(() => expect(dialogRef.close).toHaveBeenCalledWith(true));
  });

  it('disables the shell close (X) button while a save is pending, and closes normally once it resolves', async () => {
    // Left unresolved until the test drives it — proves the disabled state holds for the
    // entire in-flight window, not just synchronously right after clicking Save.
    const pending = new Subject<CategoryTreeNode>();
    const patchCategory = vi.fn(() => pending.asObservable());
    const { fixture, dialogRef } = await setup(
      { mode: 'edit', row: ROW, parentId: ROW.parentId, parentOptions: PARENT_OPTIONS },
      { patchCategory },
    );

    const root: HTMLElement = fixture.nativeElement;
    root.querySelector<HTMLButtonElement>('[data-kh-category-save]')?.click();
    fixture.detectChanges();

    await vi.waitFor(() => expect(patchCategory).toHaveBeenCalledTimes(1));
    const closeButton = root.querySelector<HTMLButtonElement>('[data-kh-dialog-close]');
    expect(closeButton?.disabled).toBe(true);
    closeButton?.click();
    expect(dialogRef.close).not.toHaveBeenCalled();

    pending.next(CATEGORY_TREE_NODE);
    pending.complete();
    fixture.detectChanges();

    await vi.waitFor(() => expect(closeButton?.disabled).toBe(false));
    await vi.waitFor(() => expect(dialogRef.close).toHaveBeenCalledWith(true));
  });

  it('is not armed by default — clicking Delete only arms it, and never calls deleteCategory by itself', async () => {
    const deleteCategory = vi.fn(() => of(undefined));
    const { fixture } = await setup(
      { mode: 'edit', row: ROW, parentId: ROW.parentId, parentOptions: PARENT_OPTIONS },
      { deleteCategory },
    );

    const root: HTMLElement = fixture.nativeElement;
    expect(root.querySelector('[data-kh-category-delete-confirm]')).toBeNull();

    root.querySelector<HTMLButtonElement>('[data-kh-category-delete-arm]')?.click();
    fixture.detectChanges();

    expect(deleteCategory).not.toHaveBeenCalled();
    expect(fixture.componentInstance.deleteArmed()).toBe(true);
    expect(root.querySelector('[data-kh-category-delete-confirm]')).not.toBeNull();
  });
});
