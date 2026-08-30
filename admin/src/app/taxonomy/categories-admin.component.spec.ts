import { HttpErrorResponse } from '@angular/common/http';
import { ApplicationInitStatus, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import type { CategoryTreeNode } from '@knowhub/contracts';
import { of, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';

import { provideKnowhubI18n } from '../i18n/provide-knowhub-i18n';
import { CategoriesAdminComponent } from './categories-admin.component';
import { TaxonomyApiService } from './taxonomy-api.service';

const ROOT: CategoryTreeNode = {
  id: '0192b2e0-0000-7000-8000-0000000000d1',
  slug: 'science',
  depth: 0,
  sortOrder: 0,
  icon: null,
  isActive: true,
  name: 'Science (uz)',
  description: null,
  children: [],
};

function treesFor(name: string): Record<'uz' | 'ru' | 'en', CategoryTreeNode[]> {
  return {
    uz: [{ ...ROOT, name: `${name} (uz)` }],
    ru: [{ ...ROOT, name: `${name} (ru)` }],
    en: [{ ...ROOT, name: `${name} (en)` }],
  };
}

async function setup(api: Partial<TaxonomyApiService>) {
  await TestBed.configureTestingModule({
    imports: [CategoriesAdminComponent],
    providers: [
      provideZonelessChangeDetection(),
      provideRouter([]),
      provideNoopAnimations(),
      ...provideKnowhubI18n(),
      { provide: TaxonomyApiService, useValue: api },
    ],
  }).compileComponents();
  await TestBed.inject(ApplicationInitStatus).donePromise;
  const fixture = TestBed.createComponent(CategoriesAdminComponent);
  fixture.detectChanges();
  return fixture;
}

describe('CategoriesAdminComponent', () => {
  it('renders the tree for the admin UI active locale (uz by default)', async () => {
    const getCategoryTreeAllLocales = vi.fn(() => of(treesFor('Science')));
    const fixture = await setup({ getCategoryTreeAllLocales });

    await vi.waitFor(() => expect(fixture.componentInstance.loading()).toBe(false));
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent as string).toContain('Science (uz)');
  });

  it('openCreate(null) arms a blank create form with a null parentId', async () => {
    const getCategoryTreeAllLocales = vi.fn(() => of(treesFor('Science')));
    const fixture = await setup({ getCategoryTreeAllLocales });
    await vi.waitFor(() => expect(fixture.componentInstance.loading()).toBe(false));

    fixture.componentInstance.openCreate(null);

    expect(fixture.componentInstance.selection()).toEqual({ parentId: null, editingId: null });
    expect(fixture.componentInstance.form.controls.parentId.value).toBeNull();
    expect(fixture.componentInstance.form.controls.slug.value).toBe('');
  });

  it('openEdit prefills slug/isActive and every locale name from the three fetched trees', async () => {
    const getCategoryTreeAllLocales = vi.fn(() => of(treesFor('Science')));
    const fixture = await setup({ getCategoryTreeAllLocales });
    await vi.waitFor(() => expect(fixture.componentInstance.loading()).toBe(false));

    fixture.componentInstance.openEdit({ node: { ...ROOT, name: 'Science (uz)' }, parentId: null });

    expect(fixture.componentInstance.selection()).toEqual({ parentId: null, editingId: ROOT.id });
    expect(fixture.componentInstance.form.controls.slug.value).toBe('science');
    expect(fixture.componentInstance.translationGroup('uz').controls.name.value).toBe(
      'Science (uz)',
    );
    expect(fixture.componentInstance.translationGroup('ru').controls.name.value).toBe(
      'Science (ru)',
    );
    expect(fixture.componentInstance.translationGroup('en').controls.name.value).toBe(
      'Science (en)',
    );
  });

  it('submit() creates a category with only the non-empty locales included', async () => {
    const getCategoryTreeAllLocales = vi.fn(() => of(treesFor('Science')));
    const createCategory = vi.fn(() => of(ROOT));
    const fixture = await setup({ getCategoryTreeAllLocales, createCategory });
    await vi.waitFor(() => expect(fixture.componentInstance.loading()).toBe(false));

    fixture.componentInstance.openCreate(null);
    fixture.componentInstance.form.controls.slug.setValue('math');
    fixture.componentInstance.translationGroup('uz').controls.name.setValue('Matematika');
    fixture.componentInstance.translationGroup('en').controls.name.setValue('  ');

    fixture.componentInstance.submit(fixture.componentInstance.selection()!);

    await vi.waitFor(() => expect(createCategory).toHaveBeenCalledTimes(1));
    expect(createCategory).toHaveBeenCalledWith(
      {
        parentId: null,
        slug: 'math',
        sortOrder: undefined,
        icon: undefined,
        isActive: true,
        translations: { uz: { name: 'Matematika' } },
      },
      'uz',
    );
  });

  it('submit() in edit mode patches the editing category by id', async () => {
    const getCategoryTreeAllLocales = vi.fn(() => of(treesFor('Science')));
    const patchCategory = vi.fn(() => of(ROOT));
    const fixture = await setup({ getCategoryTreeAllLocales, patchCategory });
    await vi.waitFor(() => expect(fixture.componentInstance.loading()).toBe(false));

    fixture.componentInstance.openEdit({ node: ROOT, parentId: null });
    fixture.componentInstance.submit(fixture.componentInstance.selection()!);

    await vi.waitFor(() => expect(patchCategory).toHaveBeenCalledTimes(1));
    expect(patchCategory).toHaveBeenCalledWith(
      ROOT.id,
      expect.objectContaining({ slug: 'science', isActive: true }),
      'uz',
    );
  });

  it('delete() removes the category and reloads the tree', async () => {
    const getCategoryTreeAllLocales = vi.fn(() => of(treesFor('Science')));
    const deleteCategory = vi.fn(() => of(undefined));
    const fixture = await setup({ getCategoryTreeAllLocales, deleteCategory });
    await vi.waitFor(() => expect(fixture.componentInstance.loading()).toBe(false));

    fixture.componentInstance.delete(ROOT.id);

    await vi.waitFor(() => expect(deleteCategory).toHaveBeenCalledWith(ROOT.id));
    await vi.waitFor(() => expect(getCategoryTreeAllLocales).toHaveBeenCalledTimes(2));
  });

  it('surfaces a translated error when the write fails, e.g. SLUG_TAKEN', async () => {
    const getCategoryTreeAllLocales = vi.fn(() => of(treesFor('Science')));
    const createCategory = vi.fn(() =>
      throwError(
        () => new HttpErrorResponse({ status: 409, error: { error: { code: 'SLUG_TAKEN' } } }),
      ),
    );
    const fixture = await setup({ getCategoryTreeAllLocales, createCategory });
    await vi.waitFor(() => expect(fixture.componentInstance.loading()).toBe(false));

    fixture.componentInstance.openCreate(null);
    fixture.componentInstance.form.controls.slug.setValue('science');
    fixture.componentInstance.submit(fixture.componentInstance.selection()!);

    await vi.waitFor(() =>
      expect(fixture.componentInstance.formErrorKey()).toBe('errors.SLUG_TAKEN'),
    );
  });
});
