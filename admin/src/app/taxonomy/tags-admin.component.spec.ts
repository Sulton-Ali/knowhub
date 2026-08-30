import { HttpErrorResponse } from '@angular/common/http';
import { ApplicationInitStatus, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import type { Tag } from '@knowhub/contracts';
import { of, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';

import { provideKnowhubI18n } from '../i18n/provide-knowhub-i18n';
import { TagsAdminComponent } from './tags-admin.component';
import { TaxonomyApiService } from './taxonomy-api.service';

const TAG: Tag = {
  id: '0192b2e0-0000-7000-8000-0000000000e1',
  slug: 'physics',
  usageCount: 4,
  name: 'Physics (uz)',
};

function tagsFor(name: string): Record<'uz' | 'ru' | 'en', Tag[]> {
  return {
    uz: [{ ...TAG, name: `${name} (uz)` }],
    ru: [{ ...TAG, name: `${name} (ru)` }],
    en: [{ ...TAG, name: `${name} (en)` }],
  };
}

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
  it('renders GET /tags rows for the admin UI active locale', async () => {
    const getTagsAllLocales = vi.fn(() => of(tagsFor('Physics')));
    const fixture = await setup({ getTagsAllLocales });

    await vi.waitFor(() => expect(fixture.componentInstance.loading()).toBe(false));
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent as string).toContain('Physics (uz)');
  });

  it('openEdit prefills slug and every locale name from the three fetched lists', async () => {
    const getTagsAllLocales = vi.fn(() => of(tagsFor('Physics')));
    const fixture = await setup({ getTagsAllLocales });
    await vi.waitFor(() => expect(fixture.componentInstance.loading()).toBe(false));

    fixture.componentInstance.openEdit({ ...TAG, name: 'Physics (uz)' });

    expect(fixture.componentInstance.selection()).toEqual({ editingId: TAG.id });
    expect(fixture.componentInstance.form.controls.slug.value).toBe('physics');
    expect(fixture.componentInstance.nameGroup('uz').controls.name.value).toBe('Physics (uz)');
    expect(fixture.componentInstance.nameGroup('ru').controls.name.value).toBe('Physics (ru)');
    expect(fixture.componentInstance.nameGroup('en').controls.name.value).toBe('Physics (en)');
  });

  it('submit() creates a tag with only the non-empty locales included', async () => {
    const getTagsAllLocales = vi.fn(() => of(tagsFor('Physics')));
    const createTag = vi.fn(() => of(TAG));
    const fixture = await setup({ getTagsAllLocales, createTag });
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

  it('submit() in edit mode patches the editing tag by id', async () => {
    const getTagsAllLocales = vi.fn(() => of(tagsFor('Physics')));
    const patchTag = vi.fn(() => of(TAG));
    const fixture = await setup({ getTagsAllLocales, patchTag });
    await vi.waitFor(() => expect(fixture.componentInstance.loading()).toBe(false));

    fixture.componentInstance.openEdit({ ...TAG, name: 'Physics (uz)' });
    fixture.componentInstance.submit(fixture.componentInstance.selection()!);

    await vi.waitFor(() => expect(patchTag).toHaveBeenCalledTimes(1));
    expect(patchTag).toHaveBeenCalledWith(
      TAG.id,
      expect.objectContaining({ slug: 'physics' }),
      'uz',
    );
  });

  it('delete() removes the tag and reloads the list', async () => {
    const getTagsAllLocales = vi.fn(() => of(tagsFor('Physics')));
    const deleteTag = vi.fn(() => of(undefined));
    const fixture = await setup({ getTagsAllLocales, deleteTag });
    await vi.waitFor(() => expect(fixture.componentInstance.loading()).toBe(false));

    fixture.componentInstance.delete(TAG.id);

    await vi.waitFor(() => expect(deleteTag).toHaveBeenCalledWith(TAG.id));
    await vi.waitFor(() => expect(getTagsAllLocales).toHaveBeenCalledTimes(2));
  });

  it('surfaces a translated error when the delete fails, e.g. TAG_IN_USE (VALIDATION_FAILED)', async () => {
    const getTagsAllLocales = vi.fn(() => of(tagsFor('Physics')));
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
    const fixture = await setup({ getTagsAllLocales, deleteTag });
    await vi.waitFor(() => expect(fixture.componentInstance.loading()).toBe(false));

    fixture.componentInstance.delete(TAG.id);

    await vi.waitFor(() =>
      expect(fixture.componentInstance.formErrorKey()).toBe('errors.VALIDATION_FAILED'),
    );
  });
});
