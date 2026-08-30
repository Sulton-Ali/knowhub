import { ApplicationInitStatus, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import type { PathAuthoringItem } from '@knowhub/contracts';
import { of, throwError } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { PathsAuthoringApiService } from '../../api/paths-authoring-api.service';
import { TaxonomyApiService } from '../../api/taxonomy-api.service';
import { provideKnowhubI18n } from '../../i18n/provide-knowhub-i18n';
import { readPathBuilderCache } from './path-builder-cache';
import { PathBuilderNewComponent } from './path-builder-new.component';

const CATEGORY_ID = '0192b2e0-0000-7000-8000-000000000c01';
const NEW_PATH_ID = '0192b2e0-0000-7000-8000-000000000p01';

function pathFixture(overrides: Partial<PathAuthoringItem> = {}): PathAuthoringItem {
  return {
    id: NEW_PATH_ID,
    authorId: 'author-1',
    categoryId: CATEGORY_ID,
    status: 'draft',
    coverMediaId: null,
    accessLevel: 'public',
    publishedAt: null,
    createdAt: '2026-08-30T10:00:00.000Z',
    translations: [
      { locale: 'uz', title: 'Boshlang‘ich yo‘l', slug: 'boshlangich-yol', description: null },
    ],
    ...overrides,
  };
}

async function setup(overrides: {
  create?: ReturnType<typeof vi.fn>;
  listCategories?: ReturnType<typeof vi.fn>;
  navigate?: ReturnType<typeof vi.fn>;
}) {
  const navigate = overrides.navigate ?? vi.fn(async () => true);
  const create = overrides.create ?? vi.fn(() => of(pathFixture()));
  const listCategories =
    overrides.listCategories ??
    vi.fn(() => of({ data: [{ id: CATEGORY_ID, name: 'Ta’lim' }], meta: { hasMore: false } }));

  await TestBed.configureTestingModule({
    imports: [PathBuilderNewComponent],
    providers: [
      provideZonelessChangeDetection(),
      ...provideKnowhubI18n(),
      { provide: Router, useValue: { navigate } },
      { provide: PathsAuthoringApiService, useValue: { create } },
      { provide: TaxonomyApiService, useValue: { listCategories } },
    ],
  }).compileComponents();
  await TestBed.inject(ApplicationInitStatus).donePromise;
  const fixture = TestBed.createComponent(PathBuilderNewComponent);
  fixture.detectChanges();
  await vi.waitFor(() => expect(fixture.componentInstance.categories().length).toBeGreaterThan(0));
  fixture.detectChanges();
  return { fixture, host: fixture.nativeElement as HTMLElement, create, navigate, listCategories };
}

afterEach(() => {
  TestBed.resetTestingModule();
});

describe('PathBuilderNewComponent — create', () => {
  it('posts the title and category as a single-locale translations array', async () => {
    const create = vi.fn(() => of(pathFixture()));
    const { fixture, host } = await setup({ create });

    const titleInput = host.querySelector<HTMLInputElement>(
      '[data-testid="path-builder-new-title"]',
    );
    titleInput!.value = 'Frontend asoslari';
    titleInput!.dispatchEvent(new Event('input'));
    fixture.componentInstance.form.controls.categoryId.setValue(CATEGORY_ID);

    await fixture.componentInstance.createDraft();

    // `createPathRequestSchema.parse` fills in `accessLevel`'s own `.default('public')` —
    // the component never sets it explicitly (no picker, matches
    // `AssessmentTestEditorComponent#createTest`'s identical omission).
    expect(create).toHaveBeenCalledWith({
      categoryId: CATEGORY_ID,
      accessLevel: 'public',
      translations: [{ locale: 'uz', title: 'Frontend asoslari' }],
    });
  });

  it('caches the created path and navigates to its edit route', async () => {
    sessionStorage.clear();
    const navigate = vi.fn(async () => true);
    const created = pathFixture();
    const create = vi.fn(() => of(created));
    const { fixture } = await setup({ create, navigate });

    fixture.componentInstance.form.setValue({
      title: 'Frontend asoslari',
      categoryId: CATEGORY_ID,
    });
    await fixture.componentInstance.createDraft();

    expect(navigate).toHaveBeenCalledWith(['/author/paths', NEW_PATH_ID, 'edit']);
    const cached = readPathBuilderCache(sessionStorage, NEW_PATH_ID);
    expect(cached).toEqual({ path: created, items: [] });
  });

  it('does not submit with a blank title', async () => {
    const create = vi.fn(() => of(pathFixture()));
    const { fixture } = await setup({ create });

    fixture.componentInstance.form.controls.title.setValue('');
    await fixture.componentInstance.createDraft();

    expect(create).not.toHaveBeenCalled();
  });

  it('surfaces the error code on a failed create', async () => {
    const create = vi.fn(() => throwError(() => new Error('boom')));
    const { fixture, host } = await setup({ create });

    fixture.componentInstance.form.setValue({ title: 'X', categoryId: CATEGORY_ID });
    await fixture.componentInstance.createDraft();
    fixture.detectChanges();

    expect(host.querySelector('[data-testid="path-builder-new-error"]')).not.toBeNull();
  });
});
