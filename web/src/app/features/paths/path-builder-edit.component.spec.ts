import { ApplicationInitStatus, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import type {
  ContentAuthoringItem,
  PathAuthoringItem,
  PathItem,
  TestAuthoringItem,
} from '@knowhub/contracts';
import { translations } from '@knowhub/i18n';
import { of } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { AssessmentAuthoringApiService } from '../../api/assessment-authoring-api.service';
import { ContentAuthoringApiService } from '../../api/content-authoring-api.service';
import { PathsAuthoringApiService } from '../../api/paths-authoring-api.service';
import { provideKnowhubI18n } from '../../i18n/provide-knowhub-i18n';
import { writePathBuilderCache, type PathBuilderCacheEntry } from './path-builder-cache';
import { PathBuilderEditComponent } from './path-builder-edit.component';

const t = translations.uz;

const PATH_ID = '0192b2e0-0000-7000-8000-000000000p01';
const CONTENT_ID = '0192b2e0-0000-7000-8000-000000000c01';
const TEST_ID = '0192b2e0-0000-7000-8000-000000000t01';

function pathFixture(overrides: Partial<PathAuthoringItem> = {}): PathAuthoringItem {
  return {
    id: PATH_ID,
    authorId: 'author-1',
    categoryId: '0192b2e0-0000-7000-8000-000000000c00',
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

function contentOption(overrides: Partial<ContentAuthoringItem> = {}): ContentAuthoringItem {
  return {
    id: CONTENT_ID,
    type: 'post',
    status: 'published',
    categoryId: '0192b2e0-0000-7000-8000-000000000c00',
    authorId: 'author-1',
    coverMediaId: null,
    videoProvider: null,
    videoUrl: null,
    videoId: null,
    videoDurationSeconds: null,
    accessLevel: 'public',
    originalLocale: 'uz',
    readingTimeMinutes: null,
    viewCount: 0,
    publishedAt: '2026-08-10T00:00:00.000Z',
    createdAt: '2026-08-01T00:00:00.000Z',
    updatedAt: '2026-08-01T00:00:00.000Z',
    translations: [{ locale: 'uz', title: 'Kirish maqolasi', slug: 'kirish', summary: null }],
    ...overrides,
  };
}

function testOption(overrides: Partial<TestAuthoringItem> = {}): TestAuthoringItem {
  return {
    id: TEST_ID,
    authorId: 'author-1',
    categoryId: '0192b2e0-0000-7000-8000-000000000c00',
    status: 'published',
    originalLocale: 'uz',
    timeLimitSeconds: 1800,
    questionCount: 10,
    passScorePercent: 70,
    maxAttempts: null,
    shuffleQuestions: true,
    shuffleOptions: true,
    revealAnswers: 'after_submit',
    pointsReward: 10,
    grantsCertificate: false,
    certificateTemplateId: null,
    availableFrom: null,
    availableTo: null,
    accessLevel: 'public',
    publishedAt: '2026-08-10T00:00:00.000Z',
    createdAt: '2026-08-01T00:00:00.000Z',
    updatedAt: '2026-08-01T00:00:00.000Z',
    latestReview: null,
    translations: [
      {
        locale: 'uz',
        title: 'Yakuniy test',
        slug: 'yakuniy-test',
        description: null,
        instructions: null,
      },
    ],
    ...overrides,
  };
}

function seedCache(entry: PathBuilderCacheEntry): void {
  writePathBuilderCache(sessionStorage, entry.path.id, entry);
}

async function setup(
  overrides: {
    path?: PathAuthoringItem;
    seedItems?: PathBuilderCacheEntry['items'];
    seedNothing?: boolean;
    patch?: ReturnType<typeof vi.fn>;
    replaceItems?: ReturnType<typeof vi.fn>;
    submit?: ReturnType<typeof vi.fn>;
    listMine?: ReturnType<typeof vi.fn>;
    listTests?: ReturnType<typeof vi.fn>;
  } = {},
) {
  sessionStorage.clear();
  const path = overrides.path ?? pathFixture();
  if (!overrides.seedNothing) {
    seedCache({ path, items: overrides.seedItems ?? [] });
  }

  const patch = overrides.patch ?? vi.fn(() => of(path));
  const replaceItems = overrides.replaceItems ?? vi.fn(() => of({ items: [] as PathItem[] }));
  const submit = overrides.submit ?? vi.fn(() => of({ ...path, status: 'in_review' as const }));
  const listMine =
    overrides.listMine ?? vi.fn(() => of({ data: [contentOption()], meta: { hasMore: false } }));
  const listTests =
    overrides.listTests ?? vi.fn(() => of({ data: [testOption()], meta: { hasMore: false } }));

  await TestBed.configureTestingModule({
    imports: [PathBuilderEditComponent],
    providers: [
      provideZonelessChangeDetection(),
      ...provideKnowhubI18n(),
      {
        provide: ActivatedRoute,
        useValue: { snapshot: { paramMap: convertToParamMap({ id: path.id }) } },
      },
      { provide: Router, useValue: { navigate: vi.fn(async () => true) } },
      { provide: PathsAuthoringApiService, useValue: { patch, replaceItems, submit } },
      { provide: ContentAuthoringApiService, useValue: { listMine } },
      { provide: AssessmentAuthoringApiService, useValue: { listTests } },
    ],
  }).compileComponents();
  await TestBed.inject(ApplicationInitStatus).donePromise;
  const fixture = TestBed.createComponent(PathBuilderEditComponent);
  fixture.detectChanges();
  await vi.waitFor(() => {
    expect(
      fixture.componentInstance.cacheMissing() || fixture.componentInstance.path() !== null,
    ).toBe(true);
  });
  fixture.detectChanges();
  return {
    fixture,
    host: fixture.nativeElement as HTMLElement,
    patch,
    replaceItems,
    submit,
    listMine,
    listTests,
  };
}

afterEach(() => {
  TestBed.resetTestingModule();
  sessionStorage.clear();
});

describe('PathBuilderEditComponent — cold open', () => {
  it('shows the honest cache-missing notice when nothing was cached for this id', async () => {
    const { host } = await setup({ seedNothing: true });

    expect(host.querySelector('[data-testid="path-builder-cache-missing"]')).not.toBeNull();
    expect(
      host.querySelector('[data-testid="path-builder-cache-missing"]')?.textContent?.trim(),
    ).toBe(t.pathBuilder.errors.cacheMissing);
  });

  it('hydrates from the session cache when present', async () => {
    const { host } = await setup();

    expect(host.querySelector('[data-testid="path-builder-cache-missing"]')).toBeNull();
    const titleInput = host.querySelector<HTMLInputElement>('[data-testid="path-builder-title"]');
    expect(titleInput?.value).toBe('Boshlang‘ich yo‘l');
  });
});

describe('PathBuilderEditComponent — read-only for published/in_review', () => {
  it('hides item and detail edit controls once published', async () => {
    const { host } = await setup({ path: pathFixture({ status: 'published' }) });

    expect(host.querySelector('[data-testid="path-builder-readonly-notice"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="path-builder-save-details"]')).toBeNull();
    expect(host.querySelector('[data-testid="path-builder-add-item"]')).toBeNull();
    expect(host.querySelector('[data-testid="path-builder-submit"]')).toBeNull();
  });

  it('hides edit controls while in_review', async () => {
    const { host } = await setup({ path: pathFixture({ status: 'in_review' }) });

    expect(host.querySelector('[data-testid="path-builder-readonly-notice"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="path-builder-save-items"]')).toBeNull();
  });

  it('shows edit controls and the rejection notice for a rejected path', async () => {
    const { host } = await setup({ path: pathFixture({ status: 'rejected' }) });

    expect(host.querySelector('[data-testid="path-builder-rejected-notice"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="path-builder-readonly-notice"]')).toBeNull();
    expect(host.querySelector('[data-testid="path-builder-add-item"]')).not.toBeNull();
  });
});

describe('PathBuilderEditComponent — items: add, reorder, remove, save', () => {
  it('adds a picked content item locally, then saves the full array on Save items', async () => {
    const replaceItems = vi.fn(() => of({ items: [] as PathItem[] }));
    const { fixture, replaceItems: rep } = await setup({ replaceItems });

    fixture.componentInstance.selectedOptionId.set(CONTENT_ID);
    fixture.componentInstance.addItem();
    expect(fixture.componentInstance.items()).toHaveLength(1);
    expect(fixture.componentInstance.items()[0]).toMatchObject({
      itemType: 'content',
      contentId: CONTENT_ID,
      isRequired: true,
    });

    await fixture.componentInstance.saveItems();

    expect(rep).toHaveBeenCalledWith(PATH_ID, {
      items: [{ itemType: 'content', contentId: CONTENT_ID, isRequired: true }],
    });
  });

  it('adds a picked test item under the test picker type', async () => {
    const { fixture } = await setup();

    fixture.componentInstance.pickerType.set('test');
    fixture.componentInstance.selectedOptionId.set(TEST_ID);
    fixture.componentInstance.addItem();

    expect(fixture.componentInstance.items()[0]).toMatchObject({
      itemType: 'test',
      testId: TEST_ID,
      isRequired: true,
    });
  });

  it('reorders items with the up/down buttons and reflects the new order in the save payload', async () => {
    const replaceItems = vi.fn(() => of({ items: [] as PathItem[] }));
    const seedItems: PathBuilderCacheEntry['items'] = [
      { clientId: 'a', itemType: 'content', contentId: 'content-a', isRequired: true, title: 'A' },
      { clientId: 'b', itemType: 'content', contentId: 'content-b', isRequired: true, title: 'B' },
    ];
    const { fixture, replaceItems: rep } = await setup({ replaceItems, seedItems });

    fixture.componentInstance.moveItem(0, 1);
    expect(fixture.componentInstance.items().map((i) => i.clientId)).toEqual(['b', 'a']);

    await fixture.componentInstance.saveItems();
    expect(rep).toHaveBeenCalledWith(PATH_ID, {
      items: [
        { itemType: 'content', contentId: 'content-b', isRequired: true },
        { itemType: 'content', contentId: 'content-a', isRequired: true },
      ],
    });
  });

  it('removes an item and excludes it from the save payload', async () => {
    const replaceItems = vi.fn(() => of({ items: [] as PathItem[] }));
    const seedItems: PathBuilderCacheEntry['items'] = [
      { clientId: 'a', itemType: 'content', contentId: 'content-a', isRequired: true, title: 'A' },
      { clientId: 'b', itemType: 'content', contentId: 'content-b', isRequired: true, title: 'B' },
    ];
    const { fixture, replaceItems: rep } = await setup({ replaceItems, seedItems });

    fixture.componentInstance.removeItem('a');
    expect(fixture.componentInstance.items().map((i) => i.clientId)).toEqual(['b']);

    await fixture.componentInstance.saveItems();
    expect(rep).toHaveBeenCalledWith(PATH_ID, {
      items: [{ itemType: 'content', contentId: 'content-b', isRequired: true }],
    });
  });

  it('mirrors the server’s rejected --> draft reopen locally after a successful items save', async () => {
    const replaceItems = vi.fn(() => of({ items: [] as PathItem[] }));
    const { fixture } = await setup({
      path: pathFixture({ status: 'rejected' }),
      replaceItems,
    });

    await fixture.componentInstance.saveItems();

    expect(fixture.componentInstance.path()?.status).toBe('draft');
  });
});

describe('PathBuilderEditComponent — save details', () => {
  it('PATCHes the active locale translation only', async () => {
    const updated = pathFixture({
      translations: [
        { locale: 'uz', title: 'Yangi sarlavha', slug: 'boshlangich-yol', description: 'Tavsif' },
      ],
    });
    const patch = vi.fn(() => of(updated));
    const { fixture } = await setup({ patch });

    fixture.componentInstance.detailsForm.setValue({
      title: 'Yangi sarlavha',
      slug: '',
      description: 'Tavsif',
    });
    await fixture.componentInstance.saveDetails();

    expect(patch).toHaveBeenCalledWith(PATH_ID, {
      translations: [
        { locale: 'uz', title: 'Yangi sarlavha', slug: undefined, description: 'Tavsif' },
      ],
    });
    expect(fixture.componentInstance.path()).toEqual(updated);
  });
});

describe('PathBuilderEditComponent — submit for review', () => {
  it('submits from draft and updates the local status', async () => {
    const submit = vi.fn(() => of(pathFixture({ status: 'in_review' })));
    const { fixture, host } = await setup({ submit });

    const button = host.querySelector<HTMLButtonElement>('[data-testid="path-builder-submit"]');
    expect(button).not.toBeNull();
    await fixture.componentInstance.submitForReview();

    expect(submit).toHaveBeenCalledWith(PATH_ID);
    expect(fixture.componentInstance.path()?.status).toBe('in_review');
  });

  it('also submits from rejected (PATCH allows in_review from rejected too)', async () => {
    const submit = vi.fn(() => of(pathFixture({ status: 'in_review' })));
    const { fixture } = await setup({ path: pathFixture({ status: 'rejected' }), submit });

    await fixture.componentInstance.submitForReview();

    expect(submit).toHaveBeenCalledWith(PATH_ID);
  });
});
