import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { HttpErrorResponse } from '@angular/common/http';
import { ApplicationInitStatus, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import type { AdminTagRow, Tag } from '@knowhub/contracts';
import { of, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';

import { provideKnowhubI18n } from '../i18n/provide-knowhub-i18n';
import { TagFormDialogComponent, type TagFormDialogData } from './tag-form-dialog.component';
import { TaxonomyApiService } from './taxonomy-api.service';

/** `ru` is deliberately absent — same "fallback resurrection" guard as
 * `CategoriesAdminComponent`'s and the old inline tag form's spec (Phase 7 T11c). */
const TAG: AdminTagRow = {
  id: '0192b2e0-0000-7000-8000-0000000000e1',
  slug: 'physics',
  usageCount: 4,
  translations: {
    uz: { name: 'Fizika' },
    en: { name: 'Physics' },
  },
};

/** `POST`/`PATCH /admin/tags`'s own response shape — a single-locale-resolved `Tag`,
 * distinct from the flat, all-locales `AdminTagRow` above. */
const TAG_RESPONSE: Tag = {
  id: TAG.id,
  slug: TAG.slug,
  usageCount: TAG.usageCount,
  name: 'Fizika',
};

async function setup(data: TagFormDialogData, api: Partial<TaxonomyApiService>) {
  const close = vi.fn();
  // `DialogShellComponent` registers/unregisters its title id on `dialogRef.containerInstance`
  // (`dialog-shell.component.ts`) — a real `Dialog.open` always sets this; this fake must
  // stub it too or the shell throws reading `_removeAriaLabelledBy` off `undefined` on destroy.
  const containerInstance = { _addAriaLabelledBy: vi.fn(), _removeAriaLabelledBy: vi.fn() };
  await TestBed.configureTestingModule({
    imports: [TagFormDialogComponent],
    providers: [
      provideZonelessChangeDetection(),
      provideRouter([]),
      provideNoopAnimations(),
      ...provideKnowhubI18n(),
      { provide: TaxonomyApiService, useValue: api },
      { provide: DIALOG_DATA, useValue: data },
      { provide: DialogRef, useValue: { close, containerInstance } },
    ],
  }).compileComponents();
  await TestBed.inject(ApplicationInitStatus).donePromise;
  const fixture = TestBed.createComponent(TagFormDialogComponent);
  fixture.detectChanges();
  // `TranslocoPipe` resolves its first value asynchronously — the title only settles a
  // tick or two after this initial render (same reason `dialog-shell.component.spec.ts`
  // polls with `vi.waitFor` rather than asserting straight after `detectChanges()`).
  await vi.waitFor(() => {
    fixture.detectChanges();
    expect(
      (fixture.nativeElement as HTMLElement).querySelector('h2')?.textContent?.trim(),
    ).not.toBe('');
  });
  return { fixture, close };
}

function clickButtonWithText(fixture: { nativeElement: HTMLElement }, text: string): void {
  const button = Array.from(fixture.nativeElement.querySelectorAll('button')).find(
    (candidate) => candidate.textContent?.trim() === text,
  );
  if (!button) {
    throw new Error(`no button with text "${text}"`);
  }
  button.click();
}

describe('TagFormDialogComponent', () => {
  it('edit mode prefills the two real locales, and the MISSING locale (ru) EMPTY — never a fallback-borrowed value', async () => {
    const { fixture } = await setup({ mode: 'edit', row: TAG }, {});

    expect(fixture.componentInstance.form.controls.slug.value).toBe('physics');
    expect(fixture.componentInstance.nameGroup('uz').controls.name.value).toBe('Fizika');
    expect(fixture.componentInstance.nameGroup('en').controls.name.value).toBe('Physics');
    expect(fixture.componentInstance.nameGroup('ru').controls.name.value).toBe('');
  });

  it('create mode starts every field empty', async () => {
    const { fixture } = await setup({ mode: 'create' }, {});

    expect(fixture.componentInstance.form.controls.slug.value).toBe('');
    expect(fixture.componentInstance.nameGroup('uz').controls.name.value).toBe('');
  });

  it('Save (edit mode) calls patchTag with the exact request body and closes with true', async () => {
    const patchTag = vi.fn(() => of(TAG_RESPONSE));
    const { fixture, close } = await setup({ mode: 'edit', row: TAG }, { patchTag });

    fixture.componentInstance.form.controls.slug.setValue('physics-2');
    fixture.componentInstance.save();

    // Exact-object match: a stray `ru` key, wrong id, or wrong locale header would all
    // fail this even though none of them is named explicitly.
    await vi.waitFor(() => expect(patchTag).toHaveBeenCalledTimes(1));
    expect(patchTag).toHaveBeenCalledWith(
      TAG.id,
      { slug: 'physics-2', translations: { uz: { name: 'Fizika' }, en: { name: 'Physics' } } },
      'uz',
    );
    await vi.waitFor(() => expect(close).toHaveBeenCalledWith(true));
  });

  it('Save (create mode) calls createTag with only the non-empty locales and closes with true', async () => {
    const createTag = vi.fn(() => of(TAG_RESPONSE));
    const { fixture, close } = await setup({ mode: 'create' }, { createTag });

    fixture.componentInstance.form.controls.slug.setValue('chemistry');
    fixture.componentInstance.nameGroup('uz').controls.name.setValue('Kimyo');
    fixture.componentInstance.save();

    await vi.waitFor(() => expect(createTag).toHaveBeenCalledTimes(1));
    expect(createTag).toHaveBeenCalledWith(
      { slug: 'chemistry', translations: { uz: { name: 'Kimyo' } } },
      'uz',
    );
    await vi.waitFor(() => expect(close).toHaveBeenCalledWith(true));
  });

  it('surfaces a translated error and does NOT close when the save fails', async () => {
    const createTag = vi.fn(() =>
      throwError(
        () =>
          new HttpErrorResponse({ status: 400, error: { error: { code: 'VALIDATION_FAILED' } } }),
      ),
    );
    const { fixture, close } = await setup({ mode: 'create' }, { createTag });

    fixture.componentInstance.form.controls.slug.setValue('chemistry');
    fixture.componentInstance.save();

    await vi.waitFor(() =>
      expect(fixture.componentInstance.formErrorKey()).toBe('errors.VALIDATION_FAILED'),
    );
    expect(close).not.toHaveBeenCalled();
  });

  it('Cancel closes the dialog and never calls the API', async () => {
    const createTag = vi.fn(() => of(TAG_RESPONSE));
    const patchTag = vi.fn(() => of(TAG_RESPONSE));
    const { fixture, close } = await setup({ mode: 'edit', row: TAG }, { createTag, patchTag });

    clickButtonWithText(fixture, 'Bekor qilish');

    expect(close).toHaveBeenCalledWith();
    expect(createTag).not.toHaveBeenCalled();
    expect(patchTag).not.toHaveBeenCalled();
  });

  it('blocks Save and never calls the API when the required slug is blank', async () => {
    const createTag = vi.fn(() => of(TAG_RESPONSE));
    const { fixture, close } = await setup({ mode: 'create' }, { createTag });

    fixture.componentInstance.save();

    expect(createTag).not.toHaveBeenCalled();
    expect(close).not.toHaveBeenCalled();
    expect(fixture.componentInstance.form.controls.slug.touched).toBe(true);
    expect(fixture.componentInstance.submitting()).toBe(false);
  });

  it('delete requires arm then confirm — a single click does not call the API', async () => {
    const deleteTag = vi.fn(() => of(undefined));
    const { fixture, close } = await setup({ mode: 'edit', row: TAG }, { deleteTag });

    expect(fixture.componentInstance.deleteArmed()).toBe(false);
    expect(deleteTag).not.toHaveBeenCalled();

    fixture.componentInstance.deleteArmed.set(true);
    expect(deleteTag).not.toHaveBeenCalled();

    fixture.componentInstance.confirmDelete();

    await vi.waitFor(() => expect(deleteTag).toHaveBeenCalledWith(TAG.id));
    await vi.waitFor(() => expect(close).toHaveBeenCalledWith(true));
  });
});
