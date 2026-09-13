import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { HttpErrorResponse } from '@angular/common/http';
import { ApplicationInitStatus, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import type { AdminTagRow, Tag } from '@knowhub/contracts';
import { Subject, of, throwError } from 'rxjs';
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
  // `DialogShellComponent` binds its `<h2>` id straight to `dialogRef.config.ariaLabelledBy`
  // (`dialog-shell.component.ts`) — a real `Dialog.open` always sets `config`, so this fake
  // must too or the shell throws reading `.ariaLabelledBy` off `undefined`.
  const config = { ariaLabelledBy: 'test-dialog-title' };
  await TestBed.configureTestingModule({
    imports: [TagFormDialogComponent],
    providers: [
      provideZonelessChangeDetection(),
      provideRouter([]),
      provideNoopAnimations(),
      ...provideKnowhubI18n(),
      { provide: TaxonomyApiService, useValue: api },
      { provide: DIALOG_DATA, useValue: data },
      { provide: DialogRef, useValue: { close, config } },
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

function findButtonWithText(fixture: { nativeElement: HTMLElement }, text: string): boolean {
  return Array.from(fixture.nativeElement.querySelectorAll('button')).some(
    (candidate) => candidate.textContent?.trim() === text,
  );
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

  it('renders the resolved edit heading (edit mode)', async () => {
    const { fixture } = await setup({ mode: 'edit', row: TAG }, {});

    expect((fixture.nativeElement as HTMLElement).querySelector('h2')?.textContent?.trim()).toBe(
      'Tegni tahrirlash',
    );
  });

  it('renders the resolved create heading and hides the delete block (create mode)', async () => {
    const { fixture } = await setup({ mode: 'create' }, {});

    expect((fixture.nativeElement as HTMLElement).querySelector('h2')?.textContent?.trim()).toBe(
      'Yangi teg',
    );
    // No row to delete in create mode — the whole arm/confirm block must be absent, not
    // merely un-armed.
    expect(findButtonWithText(fixture, 'Oʻchirish')).toBe(false);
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

  it('pressing Enter in a field (implicit form submission) calls the API', async () => {
    const createTag = vi.fn(() => of(TAG_RESPONSE));
    const { fixture } = await setup({ mode: 'create' }, { createTag });

    fixture.componentInstance.form.controls.slug.setValue('chemistry');
    // Enter in a text field triggers the browser's own implicit form submission, which
    // fires a native `submit` event on the `<form>` — dispatching that event directly is
    // the standard way to simulate it without depending on a real keypress's browser
    // internals. `(ngSubmit)` is what must pick this up and call `save()`.
    const form = (fixture.nativeElement as HTMLElement).querySelector('#tag-form');
    form?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));

    await vi.waitFor(() => expect(createTag).toHaveBeenCalledTimes(1));
    expect(createTag).toHaveBeenCalledWith({ slug: 'chemistry', translations: {} }, 'uz');
  });

  it('clicking the footer Save button (outside the <form>, via form="tag-form") also submits', async () => {
    const createTag = vi.fn(() => of(TAG_RESPONSE));
    const { fixture } = await setup({ mode: 'create' }, { createTag });

    fixture.componentInstance.form.controls.slug.setValue('chemistry');
    clickButtonWithText(fixture, 'Saqlash');

    await vi.waitFor(() => expect(createTag).toHaveBeenCalledTimes(1));
  });

  it('surfaces a translated error in a visible alert and does NOT close when the save fails', async () => {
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
    fixture.detectChanges();
    const alert = (fixture.nativeElement as HTMLElement).querySelector('[role="alert"]');
    expect(alert?.textContent?.trim()).toBe('Soʻrov maʼlumotlari notoʻgʻri.');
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

  it('clicking Save with a blank required slug shows the inline error, marks the field invalid, and never calls the API', async () => {
    const createTag = vi.fn(() => of(TAG_RESPONSE));
    const { fixture } = await setup({ mode: 'create' }, { createTag });

    clickButtonWithText(fixture, 'Saqlash');

    await vi.waitFor(() => {
      const errorEl = (fixture.nativeElement as HTMLElement).querySelector('#tag-slug-error');
      expect(errorEl?.textContent?.trim()).toBe('Slug majburiy.');
    });
    const input = (fixture.nativeElement as HTMLElement).querySelector('#tag-slug');
    expect(input?.getAttribute('aria-invalid')).toBe('true');
    expect(input?.getAttribute('aria-describedby')).toBe('tag-slug-error');
    expect(createTag).not.toHaveBeenCalled();
    expect(fixture.componentInstance.submitting()).toBe(false);
  });

  it('disables the shell close (X) button while a save is pending, and closes normally once it resolves', async () => {
    // Left unresolved until the test drives it — proves the disabled state holds for the
    // entire in-flight window, not just synchronously right after clicking Save.
    const pending = new Subject<Tag>();
    const createTag = vi.fn(() => pending.asObservable());
    const { fixture, close } = await setup({ mode: 'create' }, { createTag });

    fixture.componentInstance.form.controls.slug.setValue('chemistry');
    clickButtonWithText(fixture, 'Saqlash');
    fixture.detectChanges();

    await vi.waitFor(() => expect(createTag).toHaveBeenCalledTimes(1));
    const closeButton = (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>(
      '[data-kh-dialog-close]',
    );
    expect(closeButton?.disabled).toBe(true);
    closeButton?.click();
    expect(close).not.toHaveBeenCalled();

    pending.next(TAG_RESPONSE);
    pending.complete();
    fixture.detectChanges();

    await vi.waitFor(() => expect(closeButton?.disabled).toBe(false));
    await vi.waitFor(() => expect(close).toHaveBeenCalledWith(true));
  });

  it('delete requires arm then confirm — a single click does not call the API, and arming moves focus to Confirm', async () => {
    const deleteTag = vi.fn(() => of(undefined));
    const { fixture, close } = await setup({ mode: 'edit', row: TAG }, { deleteTag });

    clickButtonWithText(fixture, 'Oʻchirish');
    expect(deleteTag).not.toHaveBeenCalled();

    await vi.waitFor(() => {
      const confirmButton = Array.from(
        (fixture.nativeElement as HTMLElement).querySelectorAll('button'),
      ).find((candidate) => candidate.textContent?.trim() === 'Tasdiqlash');
      expect(confirmButton).toBeDefined();
      expect(document.activeElement).toBe(confirmButton);
    });
    const warning = (fixture.nativeElement as HTMLElement).querySelector('[role="alert"]');
    expect(warning?.textContent?.trim()).toBe(
      'Bu teg oʻchirilsinmi? Buni ortga qaytarib boʻlmaydi.',
    );

    clickButtonWithText(fixture, 'Tasdiqlash');

    await vi.waitFor(() => expect(deleteTag).toHaveBeenCalledWith(TAG.id));
    await vi.waitFor(() => expect(close).toHaveBeenCalledWith(true));
  });
});
