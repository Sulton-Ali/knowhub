import { ApplicationInitStatus, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import type { AdminCategoryRow } from '@knowhub/contracts';
import { of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';

import { provideKnowhubI18n } from '../i18n/provide-knowhub-i18n';
import { KhDialogService } from '../shared/dialog/kh-dialog.service';
import { CategoriesAdminComponent } from './categories-admin.component';
import { CategoryFormDialogComponent } from './category-form-dialog.component';
import { TaxonomyApiService } from './taxonomy-api.service';

/** A three-level fixture: `ROOT_A` has one child (`CHILD_B`), `ROOT_C` is a second, empty
 * root with a higher `sortOrder`, and `INACTIVE_D` is a third, deactivated root — proving
 * the table still lists inactive categories (`GET /admin/categories` includes them). */
const ROOT_A: AdminCategoryRow = {
  id: 'a',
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
const CHILD_B: AdminCategoryRow = {
  id: 'b',
  parentId: 'a',
  slug: 'physics',
  depth: 1,
  sortOrder: 0,
  icon: null,
  isActive: true,
  // `ru`/`en` deliberately absent — the exact "missing locale" shape the translation
  // chips must render muted.
  translations: { uz: { name: 'Fizika', description: null } },
};
const ROOT_C: AdminCategoryRow = {
  id: 'c',
  parentId: null,
  slug: 'math',
  depth: 0,
  sortOrder: 1,
  icon: null,
  isActive: true,
  translations: { uz: { name: 'Matematika', description: null } },
};
const INACTIVE_D: AdminCategoryRow = {
  id: 'd',
  parentId: null,
  slug: 'archived',
  depth: 0,
  sortOrder: 2,
  icon: null,
  isActive: false,
  translations: { uz: { name: 'Arxiv', description: null } },
};

const ALL_ROWS = [ROOT_A, CHILD_B, ROOT_C, INACTIVE_D];

function row(el: Element, id: string): HTMLElement {
  const found = el.querySelector<HTMLElement>(`[data-category-id="${id}"]`);
  if (!found) {
    throw new Error(`row ${id} not found`);
  }
  return found;
}

async function setup(
  api: Partial<TaxonomyApiService>,
  dialogService: Partial<KhDialogService> = {
    open: vi.fn(() => ({ closed: of(undefined) }) as never),
  },
) {
  await TestBed.configureTestingModule({
    imports: [CategoriesAdminComponent],
    providers: [
      provideZonelessChangeDetection(),
      provideRouter([]),
      provideNoopAnimations(),
      ...provideKnowhubI18n(),
      { provide: TaxonomyApiService, useValue: api },
      { provide: KhDialogService, useValue: dialogService },
    ],
  }).compileComponents();
  await TestBed.inject(ApplicationInitStatus).donePromise;
  const fixture = TestBed.createComponent(CategoriesAdminComponent);
  fixture.detectChanges();
  await vi.waitFor(() => expect(fixture.componentInstance.loading()).toBe(false));
  fixture.detectChanges();
  return fixture;
}

describe('CategoriesAdminComponent', () => {
  it('renders rows depth-first (parent immediately followed by its own children), including inactive rows', async () => {
    const getAdminCategories = vi.fn(() => of(ALL_ROWS));
    const fixture = await setup({ getAdminCategories });

    const ids = Array.from(fixture.nativeElement.querySelectorAll('[data-category-id]')).map((el) =>
      (el as HTMLElement).getAttribute('data-category-id'),
    );

    expect(ids).toEqual(['a', 'b', 'c', 'd']);
    expect(row(fixture.nativeElement, 'd').textContent).toContain('Arxiv');
  });

  it('indents a child row by its depth and marks it with a tree connector; a root row gets neither', async () => {
    const getAdminCategories = vi.fn(() => of(ALL_ROWS));
    const fixture = await setup({ getAdminCategories });

    const rootNameCell = row(fixture.nativeElement, 'a').querySelector<HTMLElement>('div');
    const childNameCell = row(fixture.nativeElement, 'b').querySelector<HTMLElement>('div');

    expect(rootNameCell?.style.paddingLeft).toBe('0px');
    expect(rootNameCell?.textContent).not.toContain('└');
    expect(childNameCell?.style.paddingLeft).toBe('20px');
    expect(childNameCell?.textContent).toContain('└');
    expect(row(fixture.nativeElement, 'b').getAttribute('data-depth')).toBe('1');
    expect(row(fixture.nativeElement, 'a').getAttribute('data-depth')).toBe('0');
  });

  it('renders a translation chip per locale, filled when that locale has a name and muted when missing', async () => {
    const getAdminCategories = vi.fn(() => of(ALL_ROWS));
    const fixture = await setup({ getAdminCategories });

    const chips = Array.from(row(fixture.nativeElement, 'b').querySelectorAll('span')).filter(
      (span) => ['uz', 'ru', 'en'].includes(span.textContent?.trim() ?? ''),
    );
    const uzChip = chips.find((c) => c.textContent?.trim() === 'uz');
    const ruChip = chips.find((c) => c.textContent?.trim() === 'ru');
    const enChip = chips.find((c) => c.textContent?.trim() === 'en');

    expect(uzChip?.className).not.toContain('border-dashed');
    expect(ruChip?.className).toContain('border-dashed');
    expect(enChip?.className).toContain('border-dashed');
  });

  it('shows the empty state when there are no categories', async () => {
    const getAdminCategories = vi.fn(() => of([]));
    const fixture = await setup({ getAdminCategories });

    expect(fixture.nativeElement.textContent).toContain('Hozircha kategoriyalar yoʻq.');
  });

  it('Edit opens the dialog with the row as data and parent options excluding itself and its descendants', async () => {
    const getAdminCategories = vi.fn(() => of(ALL_ROWS));
    const open = vi.fn(() => ({ closed: of(undefined) }) as never);
    const fixture = await setup({ getAdminCategories }, { open });

    row(fixture.nativeElement, 'a').querySelectorAll<HTMLButtonElement>('button')[0]?.click();

    expect(open).toHaveBeenCalledWith(CategoryFormDialogComponent, {
      data: {
        mode: 'edit',
        row: ROOT_A,
        parentId: null,
        parentOptions: [
          { id: 'c', label: 'Matematika' },
          { id: 'd', label: 'Arxiv' },
        ],
      },
      disableClose: true,
    });
  });

  it('Add child passes the row own id as parentId, in create mode, with no row', async () => {
    const getAdminCategories = vi.fn(() => of(ALL_ROWS));
    const open = vi.fn(() => ({ closed: of(undefined) }) as never);
    const fixture = await setup({ getAdminCategories }, { open });

    // Buttons in row `a`'s actions cell, in template order: Edit, Add child, Delete.
    row(fixture.nativeElement, 'a').querySelectorAll<HTMLButtonElement>('button')[1]?.click();

    expect(open).toHaveBeenCalledWith(CategoryFormDialogComponent, {
      data: {
        mode: 'create',
        parentId: 'a',
        parentOptions: [
          { id: 'a', label: 'Fan' },
          { id: 'b', label: '— Fizika' },
          { id: 'c', label: 'Matematika' },
          { id: 'd', label: 'Arxiv' },
        ],
      },
      disableClose: true,
    });
  });

  it('Delete opens the dialog pre-armed for the row; closing with a truthy result reloads the table', async () => {
    const getAdminCategories = vi.fn(() => of(ALL_ROWS));
    const open = vi.fn(() => ({ closed: of(true) }) as never);
    const fixture = await setup({ getAdminCategories }, { open });

    const deleteButtons = row(fixture.nativeElement, 'c').querySelectorAll<HTMLButtonElement>(
      'button',
    );
    deleteButtons[deleteButtons.length - 1]?.click();

    expect(open).toHaveBeenCalledWith(CategoryFormDialogComponent, {
      data: {
        mode: 'edit',
        row: ROOT_C,
        parentId: null,
        parentOptions: [
          { id: 'a', label: 'Fan' },
          { id: 'b', label: '— Fizika' },
          { id: 'd', label: 'Arxiv' },
        ],
        armDelete: true,
      },
      disableClose: true,
    });
    await vi.waitFor(() => expect(getAdminCategories).toHaveBeenCalledTimes(2));
  });

  it('closing a dialog without a truthy result does not reload', async () => {
    const getAdminCategories = vi.fn(() => of(ALL_ROWS));
    const open = vi.fn(() => ({ closed: of(undefined) }) as never);
    const fixture = await setup({ getAdminCategories }, { open });

    fixture.componentInstance.openCreate(null);

    expect(open).toHaveBeenCalledTimes(1);
    expect(getAdminCategories).toHaveBeenCalledTimes(1);
  });
});
