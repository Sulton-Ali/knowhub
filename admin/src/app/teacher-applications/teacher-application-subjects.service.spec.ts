import { ApplicationInitStatus, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TranslocoService } from '@jsverse/transloco';
import type { AdminCategoryRow } from '@knowhub/contracts';
import { of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';

import { provideKnowhubI18n } from '../i18n/provide-knowhub-i18n';
import { TaxonomyApiService } from '../taxonomy/taxonomy-api.service';
import { TeacherApplicationSubjectsService } from './teacher-application-subjects.service';

const MATH_CATEGORY: AdminCategoryRow = {
  id: '0192b2e0-0000-7000-8000-0000000000f1',
  parentId: null,
  slug: 'math',
  depth: 0,
  sortOrder: 0,
  icon: null,
  isActive: true,
  translations: {
    uz: { name: 'Matematika', description: null },
    ru: { name: 'Математика', description: null },
    en: { name: 'Mathematics', description: null },
  },
};

/** `en` deliberately absent — exercises the uz → ru → en fallback when the active UI
 * locale has no translation row (`backend/src/taxonomy/taxonomy-locale.ts`'s own order). */
const PHYSICS_CATEGORY: AdminCategoryRow = {
  id: '0192b2e0-0000-7000-8000-0000000000f2',
  parentId: null,
  slug: 'physics',
  depth: 0,
  sortOrder: 1,
  icon: null,
  isActive: true,
  translations: {
    ru: { name: 'Физика', description: null },
  },
};

/** No translation in ANY locale — the slug-fallback floor. */
const UNTRANSLATED_CATEGORY: AdminCategoryRow = {
  id: '0192b2e0-0000-7000-8000-0000000000f3',
  parentId: null,
  slug: 'chemistry',
  depth: 0,
  sortOrder: 2,
  icon: null,
  isActive: false,
  translations: {},
};

async function setup(getAdminCategories: TaxonomyApiService['getAdminCategories']) {
  await TestBed.configureTestingModule({
    providers: [
      provideZonelessChangeDetection(),
      ...provideKnowhubI18n(),
      { provide: TaxonomyApiService, useValue: { getAdminCategories } },
    ],
  }).compileComponents();
  await TestBed.inject(ApplicationInitStatus).donePromise;
  return TestBed.inject(TeacherApplicationSubjectsService);
}

describe('TeacherApplicationSubjectsService', () => {
  it('resolves a subjectId to its name in the active UI locale', async () => {
    const getAdminCategories = vi.fn(() =>
      of([MATH_CATEGORY]),
    ) as unknown as TaxonomyApiService['getAdminCategories'];
    const service = await setup(getAdminCategories);
    // Pinned explicitly, not left to `readStoredLocale`'s default — that default reads
    // `localStorage`, which other spec files in this suite can leave populated.
    TestBed.inject(TranslocoService).setActiveLang('uz');

    const result = await new Promise((resolve) =>
      service.resolveSubjects([MATH_CATEGORY.id]).subscribe(resolve),
    );

    expect(result).toEqual([{ id: MATH_CATEGORY.id, name: 'Matematika' }]);
  });

  it('falls back uz → ru → en when the active locale has no translation row', async () => {
    const getAdminCategories = vi.fn(() =>
      of([PHYSICS_CATEGORY]),
    ) as unknown as TaxonomyApiService['getAdminCategories'];
    const service = await setup(getAdminCategories);
    TestBed.inject(TranslocoService).setActiveLang('en');

    const result = await new Promise((resolve) =>
      service.resolveSubjects([PHYSICS_CATEGORY.id]).subscribe(resolve),
    );

    expect(result).toEqual([{ id: PHYSICS_CATEGORY.id, name: 'Физика' }]);
  });

  it('falls back to the slug when a category has no translation in any locale', async () => {
    const getAdminCategories = vi.fn(() =>
      of([UNTRANSLATED_CATEGORY]),
    ) as unknown as TaxonomyApiService['getAdminCategories'];
    const service = await setup(getAdminCategories);

    const result = await new Promise((resolve) =>
      service.resolveSubjects([UNTRANSLATED_CATEGORY.id]).subscribe(resolve),
    );

    expect(result).toEqual([{ id: UNTRANSLATED_CATEGORY.id, name: 'chemistry' }]);
  });

  it('resolves an id absent from GET /admin/categories to name: null, never throws', async () => {
    const getAdminCategories = vi.fn(() =>
      of([MATH_CATEGORY]),
    ) as unknown as TaxonomyApiService['getAdminCategories'];
    const service = await setup(getAdminCategories);

    const result = await new Promise((resolve) =>
      service.resolveSubjects(['deleted-or-wrong-id']).subscribe(resolve),
    );

    expect(result).toEqual([{ id: 'deleted-or-wrong-id', name: null }]);
  });

  it('resolves an empty subjectIds array to an empty list', async () => {
    const getAdminCategories = vi.fn(() =>
      of([MATH_CATEGORY]),
    ) as unknown as TaxonomyApiService['getAdminCategories'];
    const service = await setup(getAdminCategories);

    const result = await new Promise((resolve) => service.resolveSubjects([]).subscribe(resolve));

    expect(result).toEqual([]);
  });

  it('fetches GET /admin/categories once and shares it across repeated calls', async () => {
    const getAdminCategories = vi.fn(() =>
      of([MATH_CATEGORY]),
    ) as unknown as TaxonomyApiService['getAdminCategories'];
    const service = await setup(getAdminCategories);

    await new Promise((resolve) => service.resolveSubjects([MATH_CATEGORY.id]).subscribe(resolve));
    await new Promise((resolve) => service.resolveSubjects([MATH_CATEGORY.id]).subscribe(resolve));

    expect(getAdminCategories).toHaveBeenCalledTimes(1);
  });
});
