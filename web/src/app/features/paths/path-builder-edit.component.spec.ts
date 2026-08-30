import { ApplicationInitStatus, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import type {
  ContentAuthoringItem,
  PathItem,
  PathMineItem,
  TestAuthoringItem,
} from '@knowhub/contracts';
import { translations } from '@knowhub/i18n';
import { of } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { AssessmentAuthoringApiService } from '../../api/assessment-authoring-api.service';
import { ContentAuthoringApiService } from '../../api/content-authoring-api.service';
import { PathsAuthoringApiService } from '../../api/paths-authoring-api.service';
import { provideKnowhubI18n } from '../../i18n/provide-knowhub-i18n';
import { PathBuilderEditComponent } from './path-builder-edit.component';

const t = translations.uz;

const PATH_ID = '0192b2e0-0000-7000-8000-000000000p01';
const OTHER_PATH_ID = '0192b2e0-0000-7000-8000-000000000p02';
const CONTENT_ID = '0192b2e0-0000-7000-8000-000000000c01';
const TEST_ID = '0192b2e0-0000-7000-8000-000000000t01';

function pathItem(overrides: Partial<PathItem> = {}): PathItem {
  return {
    id: 'item-1',
    sortOrder: 0,
    itemType: 'content',
    contentId: 'content-a',
    testId: null,
    isRequired: true,
    title: 'Item A',
    ...overrides,
  };
}

function pathMineFixture(overrides: Partial<PathMineItem> = {}): PathMineItem {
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
    latestReview: null,
    items: [],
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

async function setup(
  overrides: {
    path?: PathMineItem;
    patch?: ReturnType<typeof vi.fn>;
    replaceItems?: ReturnType<typeof vi.fn>;
    submit?: ReturnType<typeof vi.fn>;
    listMine?: ReturnType<typeof vi.fn>;
    listMineContent?: ReturnType<typeof vi.fn>;
    listTests?: ReturnType<typeof vi.fn>;
    routeId?: string;
  } = {},
) {
  const path = overrides.path ?? pathMineFixture();
  const listMine =
    overrides.listMine ?? vi.fn(() => of({ data: [path], meta: { hasMore: false } }));

  const patch = overrides.patch ?? vi.fn(() => of(path));
  const replaceItems = overrides.replaceItems ?? vi.fn(() => of({ items: [] as PathItem[] }));
  const submit = overrides.submit ?? vi.fn(() => of({ ...path, status: 'in_review' as const }));
  const listMineContent =
    overrides.listMineContent ??
    vi.fn(() => of({ data: [contentOption()], meta: { hasMore: false } }));
  const listTests =
    overrides.listTests ?? vi.fn(() => of({ data: [testOption()], meta: { hasMore: false } }));

  await TestBed.configureTestingModule({
    imports: [PathBuilderEditComponent],
    providers: [
      provideZonelessChangeDetection(),
      ...provideKnowhubI18n(),
      {
        provide: ActivatedRoute,
        useValue: {
          snapshot: { paramMap: convertToParamMap({ id: overrides.routeId ?? path.id }) },
        },
      },
      { provide: Router, useValue: { navigate: vi.fn(async () => true) } },
      { provide: PathsAuthoringApiService, useValue: { listMine, patch, replaceItems, submit } },
      { provide: ContentAuthoringApiService, useValue: { listMine: listMineContent } },
      { provide: AssessmentAuthoringApiService, useValue: { listTests } },
    ],
  }).compileComponents();
  await TestBed.inject(ApplicationInitStatus).donePromise;
  const fixture = TestBed.createComponent(PathBuilderEditComponent);
  fixture.detectChanges();
  await vi.waitFor(() => expect(fixture.componentInstance.loading()).toBe(false));
  fixture.detectChanges();
  return {
    fixture,
    host: fixture.nativeElement as HTMLElement,
    patch,
    replaceItems,
    submit,
    listMine,
    listMineContent,
    listTests,
  };
}

afterEach(() => {
  TestBed.resetTestingModule();
});

describe('PathBuilderEditComponent — hydration from GET /paths/mine', () => {
  it('shows a not-found notice when the id is not among the caller’s own paths', async () => {
    const { host } = await setup({ routeId: OTHER_PATH_ID });

    expect(host.querySelector('[data-testid="path-builder-not-found"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="path-builder-not-found"]')?.textContent?.trim()).toBe(
      t.pathBuilder.errors.notFound,
    );
  });

  it('hydrates title and items from the matching row', async () => {
    const path = pathMineFixture({ items: [pathItem({ id: 'item-1', title: 'Item A' })] });
    const { fixture, host } = await setup({ path });

    const titleInput = host.querySelector<HTMLInputElement>('[data-testid="path-builder-title"]');
    expect(titleInput?.value).toBe('Boshlang‘ich yo‘l');
    expect(fixture.componentInstance.items()).toHaveLength(1);
    expect(fixture.componentInstance.items()[0]).toMatchObject({
      itemType: 'content',
      contentId: 'content-a',
      title: 'Item A',
    });
  });
});

describe('PathBuilderEditComponent — read-only for published/in_review', () => {
  it('hides item and detail edit controls once published', async () => {
    const { host } = await setup({ path: pathMineFixture({ status: 'published' }) });

    expect(host.querySelector('[data-testid="path-builder-readonly-notice"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="path-builder-save-details"]')).toBeNull();
    expect(host.querySelector('[data-testid="path-builder-add-item"]')).toBeNull();
    expect(host.querySelector('[data-testid="path-builder-submit"]')).toBeNull();
  });

  it('hides edit controls while in_review', async () => {
    const { host } = await setup({ path: pathMineFixture({ status: 'in_review' }) });

    expect(host.querySelector('[data-testid="path-builder-readonly-notice"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="path-builder-save-items"]')).toBeNull();
  });
});

describe('PathBuilderEditComponent — rejection banner shows the real reason', () => {
  it('shows the decision label, reason and date, and keeps edit controls available', async () => {
    const path = pathMineFixture({
      status: 'rejected',
      latestReview: {
        decision: 'rejected',
        reason: 'The items list is empty.',
        createdAt: '2026-08-24T09:00:00.000Z',
      },
    });
    const { host } = await setup({ path });

    const banner = host.querySelector('[data-testid="path-builder-rejection-banner"]');
    expect(banner).not.toBeNull();
    expect(
      host.querySelector('[data-testid="path-builder-rejection-decision"]')?.textContent?.trim(),
    ).toBe(t.pathBuilder.latestReview.decision.rejected);
    expect(
      host.querySelector('[data-testid="path-builder-rejection-reason"]')?.textContent?.trim(),
    ).toBe('The items list is empty.');
    expect(host.querySelector('[data-testid="path-builder-add-item"]')).not.toBeNull();
  });

  it('labels a changes_requested decision distinctly from a hard rejection', async () => {
    const path = pathMineFixture({
      status: 'rejected',
      latestReview: {
        decision: 'changes_requested',
        reason: 'Add at least one required item.',
        createdAt: '2026-08-25T09:00:00.000Z',
      },
    });
    const { host } = await setup({ path });

    expect(
      host.querySelector('[data-testid="path-builder-rejection-decision"]')?.textContent?.trim(),
    ).toBe(t.pathBuilder.latestReview.decision.changes_requested);
  });

  it('shows no banner once the status has moved on from rejected, even with a stale latestReview', async () => {
    const path = pathMineFixture({
      status: 'draft',
      latestReview: {
        decision: 'rejected',
        reason: 'Old reason.',
        createdAt: '2026-08-01T09:00:00.000Z',
      },
    });
    const { host } = await setup({ path });

    expect(host.querySelector('[data-testid="path-builder-rejection-banner"]')).toBeNull();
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
    const path = pathMineFixture({
      items: [
        pathItem({ id: 'a', contentId: 'content-a', title: 'A' }),
        pathItem({ id: 'b', contentId: 'content-b', title: 'B' }),
      ],
    });
    const { fixture, replaceItems: rep } = await setup({ replaceItems, path });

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
    const path = pathMineFixture({
      items: [
        pathItem({ id: 'a', contentId: 'content-a', title: 'A' }),
        pathItem({ id: 'b', contentId: 'content-b', title: 'B' }),
      ],
    });
    const { fixture, replaceItems: rep } = await setup({ replaceItems, path });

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
      path: pathMineFixture({ status: 'rejected' }),
      replaceItems,
    });

    await fixture.componentInstance.saveItems();

    expect(fixture.componentInstance.path()?.status).toBe('draft');
  });
});

describe('PathBuilderEditComponent — write methods guard on isEditable(), not just the template', () => {
  it('addItem/removeItem/moveItem are no-ops on a published path, called directly (bypassing the DOM)', async () => {
    const published = pathMineFixture({
      status: 'published',
      items: [
        pathItem({ id: 'a', contentId: 'content-a', title: 'A' }),
        pathItem({ id: 'b', contentId: 'content-b', title: 'B' }),
      ],
    });
    const replaceItems = vi.fn(() => of({ items: [] as PathItem[] }));
    const patch = vi.fn(() => of(published));
    const submit = vi.fn(() => of(published));
    const { fixture } = await setup({ path: published, replaceItems, patch, submit });

    const before = fixture.componentInstance.items();

    fixture.componentInstance.selectedOptionId.set(CONTENT_ID);
    fixture.componentInstance.addItem();
    fixture.componentInstance.removeItem('a');
    fixture.componentInstance.moveItem(0, 1);

    // No state change from any of the three calls...
    expect(fixture.componentInstance.items()).toBe(before);
    expect(fixture.componentInstance.items()).toHaveLength(2);
    // ...and nothing downstream reached the network — the guard stops the local
    // mutation `saveItems` would otherwise have gone on to PUT.
    expect(replaceItems).not.toHaveBeenCalled();
    expect(patch).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
  });
});

describe('PathBuilderEditComponent — save details', () => {
  it('PATCHes the active locale translation only', async () => {
    const updated = pathMineFixture({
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
    expect(fixture.componentInstance.path()?.translations).toEqual(updated.translations);
  });
});

describe('PathBuilderEditComponent — submit for review', () => {
  it('submits from draft and updates the local status', async () => {
    const submit = vi.fn(() => of(pathMineFixture({ status: 'in_review' })));
    const { fixture, host } = await setup({ submit });

    const button = host.querySelector<HTMLButtonElement>('[data-testid="path-builder-submit"]');
    expect(button).not.toBeNull();
    await fixture.componentInstance.submitForReview();

    expect(submit).toHaveBeenCalledWith(PATH_ID);
    expect(fixture.componentInstance.path()?.status).toBe('in_review');
  });

  it('also submits from rejected (PATCH allows in_review from rejected too)', async () => {
    const submit = vi.fn(() => of(pathMineFixture({ status: 'in_review' })));
    const { fixture } = await setup({ path: pathMineFixture({ status: 'rejected' }), submit });

    await fixture.componentInstance.submitForReview();

    expect(submit).toHaveBeenCalledWith(PATH_ID);
  });
});
