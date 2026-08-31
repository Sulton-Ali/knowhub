import { HttpErrorResponse } from '@angular/common/http';
import { ApplicationInitStatus, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import type { AdminTagRow, Tag } from '@knowhub/contracts';
import { of, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';

import { provideKnowhubI18n } from '../i18n/provide-knowhub-i18n';
import { TagsAdminComponent } from './tags-admin.component';
import { TaxonomyApiService } from './taxonomy-api.service';

/** `ru` is deliberately absent — see `CategoriesAdminComponent`'s spec for the full
 * "fallback resurrection" writeup this shape guards against (Phase 7 T11c fix pass). */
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

async function setup(api: Partial<TaxonomyApiService>) {
  await TestBed.configureTestingModule({
    imports: [TagsAdminComponent],
    providers: [
      provideZonelessChangeDetection(),
      provideRouter([]),
      provideNoopAnimations(),
      ...provideKnowhubI18n(),
      { provide: TaxonomyApiService, useValue: api },
    ],
  }).compileComponents();
  await TestBed.inject(ApplicationInitStatus).donePromise;
  const fixture = TestBed.createComponent(TagsAdminComponent);
  fixture.detectChanges();
  return fixture;
}

describe('TagsAdminComponent', () => {
  it('renders GET /admin/tags rows for the admin UI active locale', async () => {
    const getAdminTags = vi.fn(() => of([TAG]));
    const fixture = await setup({ getAdminTags });

    await vi.waitFor(() => expect(fixture.componentInstance.loading()).toBe(false));
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent as string).toContain('Fizika');
  });

  it('shows the empty state when there are no tags', async () => {
    const getAdminTags = vi.fn(() => of([]));
    const fixture = await setup({ getAdminTags });

    await vi.waitFor(() => expect(fixture.componentInstance.loading()).toBe(false));
    fixture.detectChanges();

    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('Hozircha teglar yoʻq.');
    expect(text).toContain('Siz qoʻshgan teglar shu yerda koʻrinadi.');
  });

  it('openEdit prefills the two real locales, and the MISSING locale (ru) EMPTY — never a fallback-borrowed value', async () => {
    const getAdminTags = vi.fn(() => of([TAG]));
    const fixture = await setup({ getAdminTags });
    await vi.waitFor(() => expect(fixture.componentInstance.loading()).toBe(false));

    fixture.componentInstance.openEdit(TAG);

    expect(fixture.componentInstance.selection()).toEqual({ editingId: TAG.id });
    expect(fixture.componentInstance.form.controls.slug.value).toBe('physics');
    expect(fixture.componentInstance.nameGroup('uz').controls.name.value).toBe('Fizika');
    expect(fixture.componentInstance.nameGroup('en').controls.name.value).toBe('Physics');
    expect(fixture.componentInstance.nameGroup('ru').controls.name.value).toBe('');
  });

  it('submit() after editing only the slug omits the never-translated locale (ru) from the payload entirely', async () => {
    const getAdminTags = vi.fn(() => of([TAG]));
    const patchTag = vi.fn(() => of(TAG_RESPONSE));
    const fixture = await setup({ getAdminTags, patchTag });
    await vi.waitFor(() => expect(fixture.componentInstance.loading()).toBe(false));

    fixture.componentInstance.openEdit(TAG);
    fixture.componentInstance.form.controls.slug.setValue('physics-2');

    fixture.componentInstance.submit(fixture.componentInstance.selection()!);

    // Exact-object match: a stray `ru` key would fail this even though the assertion
    // never names `ru` explicitly.
    await vi.waitFor(() => expect(patchTag).toHaveBeenCalledTimes(1));
    expect(patchTag).toHaveBeenCalledWith(
      TAG.id,
      {
        slug: 'physics-2',
        translations: { uz: { name: 'Fizika' }, en: { name: 'Physics' } },
      },
      'uz',
    );
  });

  it('submit() creates a tag with only the non-empty locales included', async () => {
    const getAdminTags = vi.fn(() => of([TAG]));
    const createTag = vi.fn(() => of(TAG_RESPONSE));
    const fixture = await setup({ getAdminTags, createTag });
    await vi.waitFor(() => expect(fixture.componentInstance.loading()).toBe(false));

    fixture.componentInstance.openCreate();
    fixture.componentInstance.form.controls.slug.setValue('chemistry');
    fixture.componentInstance.nameGroup('uz').controls.name.setValue('Kimyo');

    fixture.componentInstance.submit(fixture.componentInstance.selection()!);

    await vi.waitFor(() => expect(createTag).toHaveBeenCalledTimes(1));
    expect(createTag).toHaveBeenCalledWith(
      { slug: 'chemistry', translations: { uz: { name: 'Kimyo' } } },
      'uz',
    );
  });

  it('submit() does nothing and never calls the API when the form is invalid (blank slug)', async () => {
    const getAdminTags = vi.fn(() => of([TAG]));
    const createTag = vi.fn(() => of(TAG_RESPONSE));
    const fixture = await setup({ getAdminTags, createTag });
    await vi.waitFor(() => expect(fixture.componentInstance.loading()).toBe(false));

    fixture.componentInstance.openCreate();
    fixture.componentInstance.form.controls.slug.setValue('');

    fixture.componentInstance.submit(fixture.componentInstance.selection()!);

    expect(createTag).not.toHaveBeenCalled();
    expect(fixture.componentInstance.form.controls.slug.touched).toBe(true);
    expect(fixture.componentInstance.submitting()).toBe(false);
  });

  it('delete requires arm then confirm — a single click does not call the API', async () => {
    const getAdminTags = vi.fn(() => of([TAG]));
    const deleteTag = vi.fn(() => of(undefined));
    const fixture = await setup({ getAdminTags, deleteTag });
    await vi.waitFor(() => expect(fixture.componentInstance.loading()).toBe(false));
    fixture.componentInstance.openEdit(TAG);

    expect(fixture.componentInstance.deleteArmed()).toBe(false);
    expect(deleteTag).not.toHaveBeenCalled();

    fixture.componentInstance.deleteArmed.set(true);
    expect(deleteTag).not.toHaveBeenCalled();

    fixture.componentInstance.confirmDelete(TAG.id);

    await vi.waitFor(() => expect(deleteTag).toHaveBeenCalledWith(TAG.id));
    await vi.waitFor(() => expect(getAdminTags).toHaveBeenCalledTimes(2));
  });

  it('surfaces a translated error when the delete fails, e.g. TAG_IN_USE (VALIDATION_FAILED)', async () => {
    const getAdminTags = vi.fn(() => of([TAG]));
    const deleteTag = vi.fn(() =>
      throwError(
        () =>
          new HttpErrorResponse({
            status: 400,
            error: {
              error: {
                code: 'VALIDATION_FAILED',
                details: { fields: [{ path: 'id', code: 'TAG_IN_USE' }] },
              },
            },
          }),
      ),
    );
    const fixture = await setup({ getAdminTags, deleteTag });
    await vi.waitFor(() => expect(fixture.componentInstance.loading()).toBe(false));
    fixture.componentInstance.openEdit(TAG);

    fixture.componentInstance.deleteArmed.set(true);
    fixture.componentInstance.confirmDelete(TAG.id);

    await vi.waitFor(() =>
      expect(fixture.componentInstance.formErrorKey()).toBe('errors.VALIDATION_FAILED'),
    );
  });
});
