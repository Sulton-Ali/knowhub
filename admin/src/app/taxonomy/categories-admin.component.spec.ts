import { HttpErrorResponse } from '@angular/common/http';
import { ApplicationInitStatus, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import type { AdminCategoryRow, CategoryTreeNode } from '@knowhub/contracts';
import { of, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';

import { provideKnowhubI18n } from '../i18n/provide-knowhub-i18n';
import { CategoriesAdminComponent } from './categories-admin.component';
import { TaxonomyApiService } from './taxonomy-api.service';

/** `ru` is deliberately absent — this is the exact "partially translated" shape the
 * fallback-resurrection fix (Phase 7 T11c fix pass, item 1) depends on: `GET
 * /admin/categories`'s `translations` map carries only the locales with a real
 * `category_translations` row, never a fallback-borrowed one. */
const ROOT: AdminCategoryRow = {
  id: '0192b2e0-0000-7000-8000-0000000000d1',
  parentId: null,
  slug: 'science',
  depth: 0,
  sortOrder: 0,
  icon: null,
  isActive: true,
  translations: {
    uz: { name: 'Fan', description: null },
    en: { name: 'Science', description: null },
  },
};

/** `POST`/`PATCH /admin/categories`'s own response shape — a single-locale-resolved
 * `CategoryTreeNode`, distinct from the flat, all-locales `AdminCategoryRow` above. */
const CATEGORY_TREE_NODE: CategoryTreeNode = {
  id: ROOT.id,
  slug: ROOT.slug,
  depth: ROOT.depth,
  sortOrder: ROOT.sortOrder,
  icon: ROOT.icon,
  isActive: ROOT.isActive,
  name: 'Fan',
  description: null,
  children: [],
};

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
  it('renders the tree for the admin UI active locale (uz by default), including inactive rows', async () => {
    const inactive: AdminCategoryRow = {
      ...ROOT,
      id: 'inactive-1',
      slug: 'archived',
      isActive: false,
      translations: { uz: { name: 'Arxiv', description: null } },
    };
    const getAdminCategories = vi.fn(() => of([ROOT, inactive]));
    const fixture = await setup({ getAdminCategories });

    await vi.waitFor(() => expect(fixture.componentInstance.loading()).toBe(false));
    fixture.detectChanges();

    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('Fan');
    expect(text).toContain('Arxiv');
  });

  it('shows the empty state when there are no categories', async () => {
    const getAdminCategories = vi.fn(() => of([]));
    const fixture = await setup({ getAdminCategories });

    await vi.waitFor(() => expect(fixture.componentInstance.loading()).toBe(false));
    fixture.detectChanges();

    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('Hozircha kategoriyalar yoʻq.');
    expect(text).toContain('Kontentni tartiblashni boshlash uchun ildiz kategoriya qoʻshing.');
  });

  it('openCreate(null) arms a blank create form with a null parentId', async () => {
    const getAdminCategories = vi.fn(() => of([ROOT]));
    const fixture = await setup({ getAdminCategories });
    await vi.waitFor(() => expect(fixture.componentInstance.loading()).toBe(false));

    fixture.componentInstance.openCreate(null);

    expect(fixture.componentInstance.selection()).toEqual({ parentId: null, editingId: null });
    expect(fixture.componentInstance.form.controls.parentId.value).toBeNull();
    expect(fixture.componentInstance.form.controls.slug.value).toBe('');
  });

  it('openEdit prefills the two real locales, and the MISSING locale (ru) EMPTY — never a fallback-borrowed value', async () => {
    const getAdminCategories = vi.fn(() => of([ROOT]));
    const fixture = await setup({ getAdminCategories });
    await vi.waitFor(() => expect(fixture.componentInstance.loading()).toBe(false));

    fixture.componentInstance.openEdit({
      node: fixture.componentInstance.tree()[0]!,
      parentId: null,
    });

    expect(fixture.componentInstance.selection()).toEqual({ parentId: null, editingId: ROOT.id });
    expect(fixture.componentInstance.form.controls.slug.value).toBe('science');
    expect(fixture.componentInstance.translationGroup('uz').controls.name.value).toBe('Fan');
    expect(fixture.componentInstance.translationGroup('en').controls.name.value).toBe('Science');
    expect(fixture.componentInstance.translationGroup('ru').controls.name.value).toBe('');
    expect(fixture.componentInstance.translationGroup('ru').controls.description.value).toBe('');
  });

  it('submit() after editing only sortOrder omits the never-translated locale (ru) from the payload entirely', async () => {
    const getAdminCategories = vi.fn(() => of([ROOT]));
    const patchCategory = vi.fn(() => of(CATEGORY_TREE_NODE));
    const fixture = await setup({ getAdminCategories, patchCategory });
    await vi.waitFor(() => expect(fixture.componentInstance.loading()).toBe(false));

    fixture.componentInstance.openEdit({
      node: fixture.componentInstance.tree()[0]!,
      parentId: null,
    });
    fixture.componentInstance.form.controls.sortOrder.setValue(5);

    fixture.componentInstance.submit(fixture.componentInstance.selection()!);

    // Exact-object match: a stray `ru` key would fail this even though the assertion
    // never names `ru` explicitly — `toHaveBeenCalledWith` requires an exact match, so an
    // extra key is exactly as much a failure as a missing one.
    await vi.waitFor(() => expect(patchCategory).toHaveBeenCalledTimes(1));
    expect(patchCategory).toHaveBeenCalledWith(
      ROOT.id,
      {
        parentId: null,
        slug: 'science',
        sortOrder: 5,
        icon: undefined,
        isActive: true,
        translations: {
          uz: { name: 'Fan' },
          en: { name: 'Science' },
        },
      },
      'uz',
    );
  });

  it('submit() creates a category with only the non-empty locales included', async () => {
    const getAdminCategories = vi.fn(() => of([ROOT]));
    const createCategory = vi.fn(() => of(CATEGORY_TREE_NODE));
    const fixture = await setup({ getAdminCategories, createCategory });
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

  it('submit() does nothing and never calls the API when the form is invalid (blank slug)', async () => {
    const getAdminCategories = vi.fn(() => of([ROOT]));
    const createCategory = vi.fn(() => of(CATEGORY_TREE_NODE));
    const fixture = await setup({ getAdminCategories, createCategory });
    await vi.waitFor(() => expect(fixture.componentInstance.loading()).toBe(false));

    fixture.componentInstance.openCreate(null);
    fixture.componentInstance.form.controls.slug.setValue('');

    fixture.componentInstance.submit(fixture.componentInstance.selection()!);

    expect(createCategory).not.toHaveBeenCalled();
    expect(fixture.componentInstance.form.controls.slug.touched).toBe(true);
    expect(fixture.componentInstance.submitting()).toBe(false);
  });

  it('delete requires arm then confirm — a single click does not call the API', async () => {
    const getAdminCategories = vi.fn(() => of([ROOT]));
    const deleteCategory = vi.fn(() => of(undefined));
    const fixture = await setup({ getAdminCategories, deleteCategory });
    await vi.waitFor(() => expect(fixture.componentInstance.loading()).toBe(false));
    fixture.componentInstance.openEdit({
      node: fixture.componentInstance.tree()[0]!,
      parentId: null,
    });

    expect(fixture.componentInstance.deleteArmed()).toBe(false);
    expect(deleteCategory).not.toHaveBeenCalled();

    fixture.componentInstance.deleteArmed.set(true);
    expect(deleteCategory).not.toHaveBeenCalled();

    fixture.componentInstance.confirmDelete(ROOT.id);

    await vi.waitFor(() => expect(deleteCategory).toHaveBeenCalledWith(ROOT.id));
    await vi.waitFor(() => expect(getAdminCategories).toHaveBeenCalledTimes(2));
  });

  it('surfaces a translated error when the write fails, e.g. SLUG_TAKEN', async () => {
    const getAdminCategories = vi.fn(() => of([ROOT]));
    const createCategory = vi.fn(() =>
      throwError(
        () => new HttpErrorResponse({ status: 409, error: { error: { code: 'SLUG_TAKEN' } } }),
      ),
    );
    const fixture = await setup({ getAdminCategories, createCategory });
    await vi.waitFor(() => expect(fixture.componentInstance.loading()).toBe(false));

    fixture.componentInstance.openCreate(null);
    fixture.componentInstance.form.controls.slug.setValue('science');
    fixture.componentInstance.submit(fixture.componentInstance.selection()!);

    await vi.waitFor(() =>
      expect(fixture.componentInstance.formErrorKey()).toBe('errors.SLUG_TAKEN'),
    );
  });
});
