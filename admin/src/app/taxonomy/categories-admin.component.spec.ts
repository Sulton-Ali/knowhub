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

/**
 * A five-level-deep fixture, deliberately declared OUT of both sort orders it must
 * survive:
 * - root siblings `a`/`b`/`c` disagree between declaration order (`a`, then `b`, `c` —
 *   see `ALL_ROWS` below) and `sortOrder` order (`c`=1 sorts first; `a`/`b` tie at 5);
 * - the `a`/`b` tie is broken by `slug` — `arts` (`b`) before `science` (`a`) — with `b`
 *   declared AFTER `a` in the array, so a naive "keep declaration order" bug would put
 *   `a` before `b`.
 *
 * `a1` (depth 1, child of `a`) and `a1x` (depth 2, grandchild of `a`) prove the table
 * renders all three of `categories.depth`'s levels (`04-DATA-MODEL.md` § 2), not just
 * two. `d` is a fourth root, inactive, proving `GET /admin/categories`'s inactive rows
 * still render.
 */
const ROOT_A: AdminCategoryRow = {
  id: 'a',
  parentId: null,
  slug: 'science',
  depth: 0,
  sortOrder: 5,
  icon: null,
  isActive: true,
  translations: {
    uz: { name: 'Fan', description: null },
    en: { name: 'Science', description: null },
  },
};
const CHILD_A1: AdminCategoryRow = {
  id: 'a1',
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
const GRANDCHILD_A1X: AdminCategoryRow = {
  id: 'a1x',
  parentId: 'a1',
  slug: 'quantum',
  depth: 2,
  sortOrder: 0,
  icon: null,
  isActive: true,
  translations: { uz: { name: 'Kvant', description: null } },
};
const ROOT_B: AdminCategoryRow = {
  id: 'b',
  parentId: null,
  slug: 'arts',
  depth: 0,
  sortOrder: 5,
  icon: null,
  isActive: true,
  translations: { uz: { name: 'Sanʼat', description: null } },
};
const ROOT_C: AdminCategoryRow = {
  id: 'c',
  parentId: null,
  slug: 'zzz-root',
  depth: 0,
  sortOrder: 1,
  icon: null,
  isActive: true,
  translations: { uz: { name: 'Oxirgi', description: null } },
};
const INACTIVE_D: AdminCategoryRow = {
  id: 'd',
  parentId: null,
  slug: 'archived',
  depth: 0,
  sortOrder: 99,
  icon: null,
  isActive: false,
  translations: { uz: { name: 'Arxiv', description: null } },
};

/** Declaration order: `a` (and its own subtree) first, then `b`, `c`, `d` — the correct
 * rendered order (`c`, `b`, `a`, `a1`, `a1x`, `d`) matches this in NEITHER root position
 * nor tie-break, so a lost/weakened sort silently reproduces this array's own order
 * instead and the id-sequence assertions below catch it. */
const ALL_ROWS = [ROOT_A, CHILD_A1, GRANDCHILD_A1X, ROOT_B, ROOT_C, INACTIVE_D];
const EXPECTED_ORDER = ['c', 'b', 'a', 'a1', 'a1x', 'd'];

/** An orphan row — `parentId` points at an id absent from the loaded set entirely
 * (neither `null` nor any other row's `id`). `GET /admin/categories` cannot actually
 * produce this (every non-null `parentId` is a foreign key), but it is the shape that
 * proves the empty state is gated on the RENDERED (flattened) collection, not the raw
 * one — a raw response that resolves to nothing displayable must still show the empty
 * state, not a bare table header. */
const ORPHAN_ROW: AdminCategoryRow = {
  id: 'orphan',
  parentId: 'missing-parent',
  slug: 'orphan',
  depth: 1,
  sortOrder: 0,
  icon: null,
  isActive: true,
  translations: { uz: { name: 'Yetim', description: null } },
};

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
  it('orders rows depth-first, honoring sortOrder over declaration order, and breaks a sortOrder tie by slug', async () => {
    const getAdminCategories = vi.fn(() => of(ALL_ROWS));
    const fixture = await setup({ getAdminCategories });

    const ids = Array.from(fixture.nativeElement.querySelectorAll('[data-category-id]')).map((el) =>
      (el as HTMLElement).getAttribute('data-category-id'),
    );

    expect(ids).toEqual(EXPECTED_ORDER);
  });

  it('includes inactive rows, with an "Inactive" status chip', async () => {
    const getAdminCategories = vi.fn(() => of(ALL_ROWS));
    const fixture = await setup({ getAdminCategories });

    expect(row(fixture.nativeElement, 'd').textContent).toContain('Arxiv');
    expect(row(fixture.nativeElement, 'd').textContent).toContain('Faol emas');
  });

  it('indents a depth-1 and a depth-2 row by their own depth, each with a tree connector; a root row gets neither', async () => {
    const getAdminCategories = vi.fn(() => of(ALL_ROWS));
    const fixture = await setup({ getAdminCategories });

    const rootNameCell = row(fixture.nativeElement, 'a').querySelector<HTMLElement>('div');
    const childNameCell = row(fixture.nativeElement, 'a1').querySelector<HTMLElement>('div');
    const grandchildNameCell = row(fixture.nativeElement, 'a1x').querySelector<HTMLElement>('div');

    expect(rootNameCell?.style.paddingLeft).toBe('0px');
    expect(rootNameCell?.textContent).not.toContain('└');
    expect(childNameCell?.style.paddingLeft).toBe('20px');
    expect(childNameCell?.textContent).toContain('└');
    expect(grandchildNameCell?.style.paddingLeft).toBe('40px');
    expect(grandchildNameCell?.textContent).toContain('└');

    expect(row(fixture.nativeElement, 'a').getAttribute('data-depth')).toBe('0');
    expect(row(fixture.nativeElement, 'a1').getAttribute('data-depth')).toBe('1');
    expect(row(fixture.nativeElement, 'a1x').getAttribute('data-depth')).toBe('2');
  });

  it('hides "Add subcategory" on a depth-2 row (the max depth) but shows it on depth 0/1 rows', async () => {
    const getAdminCategories = vi.fn(() => of(ALL_ROWS));
    const fixture = await setup({ getAdminCategories });

    expect(
      row(fixture.nativeElement, 'a').querySelector('[data-kh-category-add-child]'),
    ).not.toBeNull();
    expect(
      row(fixture.nativeElement, 'a1').querySelector('[data-kh-category-add-child]'),
    ).not.toBeNull();
    expect(
      row(fixture.nativeElement, 'a1x').querySelector('[data-kh-category-add-child]'),
    ).toBeNull();
  });

  it('renders a translation chip per locale, filled when that locale has a name and muted when missing', async () => {
    const getAdminCategories = vi.fn(() => of(ALL_ROWS));
    const fixture = await setup({ getAdminCategories });

    const chips = Array.from(row(fixture.nativeElement, 'a1').querySelectorAll('span')).filter(
      (span) => ['uz', 'ru', 'en'].includes(span.textContent?.trim() ?? ''),
    );
    const uzChip = chips.find((c) => c.textContent?.trim() === 'uz');
    const ruChip = chips.find((c) => c.textContent?.trim() === 'ru');
    const enChip = chips.find((c) => c.textContent?.trim() === 'en');

    expect(uzChip?.className).not.toContain('border-dashed');
    expect(ruChip?.className).toContain('border-dashed');
    expect(enChip?.className).toContain('border-dashed');
  });

  it('announces the parent name to assistive tech on a child row (sr-only), and has none on a root row', async () => {
    const getAdminCategories = vi.fn(() => of(ALL_ROWS));
    const fixture = await setup({ getAdminCategories });

    const childSrOnly = row(fixture.nativeElement, 'a1').querySelector('.sr-only');
    expect(childSrOnly?.textContent).toContain('Fan');

    expect(row(fixture.nativeElement, 'a').querySelector('.sr-only')).toBeNull();
  });

  it('shows the empty state when there are no categories at all', async () => {
    const getAdminCategories = vi.fn(() => of([]));
    const fixture = await setup({ getAdminCategories });

    expect(fixture.nativeElement.textContent).toContain('Hozircha kategoriyalar yoʻq.');
  });

  it('shows the empty state (not a bare table) when every loaded row is an orphan that renders nothing', async () => {
    const getAdminCategories = vi.fn(() => of([ORPHAN_ROW]));
    const fixture = await setup({ getAdminCategories });

    expect(fixture.componentInstance.rows().length).toBe(1);
    expect(fixture.componentInstance.tableRows().length).toBe(0);
    expect(fixture.nativeElement.querySelectorAll('[data-category-id]').length).toBe(0);
    expect(fixture.nativeElement.textContent).toContain('Hozircha kategoriyalar yoʻq.');
  });

  it('Edit opens the dialog with the row as data and parent options excluding itself and its descendants', async () => {
    const getAdminCategories = vi.fn(() => of(ALL_ROWS));
    const open = vi.fn(() => ({ closed: of(undefined) }) as never);
    const fixture = await setup({ getAdminCategories }, { open });

    row(fixture.nativeElement, 'a')
      .querySelector<HTMLButtonElement>('[data-kh-category-edit]')
      ?.click();

    expect(open).toHaveBeenCalledWith(CategoryFormDialogComponent, {
      data: {
        mode: 'edit',
        row: ROOT_A,
        parentId: null,
        parentOptions: [
          { id: 'c', label: 'Oxirgi' },
          { id: 'b', label: 'Sanʼat' },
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

    row(fixture.nativeElement, 'a1')
      .querySelector<HTMLButtonElement>('[data-kh-category-add-child]')
      ?.click();

    expect(open).toHaveBeenCalledWith(CategoryFormDialogComponent, {
      data: {
        mode: 'create',
        parentId: 'a1',
        parentOptions: [
          { id: 'c', label: 'Oxirgi' },
          { id: 'b', label: 'Sanʼat' },
          { id: 'a', label: 'Fan' },
          { id: 'a1', label: '— Fizika' },
          { id: 'a1x', label: '— — Kvant' },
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

    row(fixture.nativeElement, 'c')
      .querySelector<HTMLButtonElement>('[data-kh-category-delete]')
      ?.click();

    expect(open).toHaveBeenCalledWith(CategoryFormDialogComponent, {
      data: {
        mode: 'edit',
        row: ROOT_C,
        parentId: null,
        parentOptions: [
          { id: 'b', label: 'Sanʼat' },
          { id: 'a', label: 'Fan' },
          { id: 'a1', label: '— Fizika' },
          { id: 'a1x', label: '— — Kvant' },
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

  it('maps each row action to the shared button variant the owner ruled for its action type', async () => {
    const getAdminCategories = vi.fn(() => of(ALL_ROWS));
    const fixture = await setup({ getAdminCategories });

    const root = fixture.nativeElement as HTMLElement;
    const addRoot = root.querySelector<HTMLButtonElement>('[khActions]');
    const edit = row(fixture.nativeElement, 'a').querySelector<HTMLButtonElement>(
      '[data-kh-category-edit]',
    );
    const deleteArm = row(fixture.nativeElement, 'a').querySelector<HTMLButtonElement>(
      '[data-kh-category-delete]',
    );

    // Add root — a Create action — is BTN_PRIMARY (solid accent fill).
    expect(addRoot?.className).toContain('bg-[var(--kh-color-accent)]');
    // Edit is BTN_SECONDARY (bordered, neutral text).
    expect(edit?.className).toContain('border-[var(--kh-color-border-strong)]');
    // Delete is the arming click of a two-step confirm — BTN_DANGER_STROKED, not solid.
    expect(deleteArm?.className).toContain('border-[var(--kh-status-rejected-border)]');
    expect(deleteArm?.className).not.toContain('bg-[var(--kh-status-rejected-text)]');
  });
});
