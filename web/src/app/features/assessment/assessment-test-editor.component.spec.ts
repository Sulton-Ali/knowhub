import { ApplicationInitStatus, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import type { TestAuthoringDetailResponse, TestAuthoringItem } from '@knowhub/contracts';
import { translations } from '@knowhub/i18n';
import { of } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { AssessmentAuthoringApiService } from '../../api/assessment-authoring-api.service';
import { TaxonomyApiService } from '../../api/taxonomy-api.service';
import { provideKnowhubI18n } from '../../i18n/provide-knowhub-i18n';
import { AssessmentTestEditorComponent } from './assessment-test-editor.component';

const t = translations.uz;

const TEST_ID = '0192b2e0-0000-7000-8000-000000000e01';
const CATEGORY_ID = '0192b2e0-0000-7000-8000-000000000e02';

// `TestLatestReview` is not re-exported from `@knowhub/contracts`'s index (only
// `TestAuthoringDetailResponse` is) — derived here rather than widening the package's
// public surface, mirroring `content-editor.component.spec.ts`'s same workaround.
type TestLatestReview = NonNullable<TestAuthoringDetailResponse['latestReview']>;

function testItemFixture(overrides: Partial<TestAuthoringItem> = {}): TestAuthoringItem {
  return {
    id: TEST_ID,
    authorId: 'author-1',
    categoryId: CATEGORY_ID,
    status: 'draft',
    originalLocale: 'uz',
    timeLimitSeconds: 1800,
    questionCount: 20,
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
    accessLevel: 'registered',
    publishedAt: null,
    createdAt: '2026-08-04T10:00:00.000Z',
    updatedAt: '2026-08-04T10:00:00.000Z',
    translations: [
      { locale: 'uz', title: 'Test 1', slug: 'test-1', description: null, instructions: null },
    ],
    ...overrides,
  };
}

function testDetailFixture(
  overrides: Partial<TestAuthoringDetailResponse> = {},
): TestAuthoringDetailResponse {
  return {
    ...testItemFixture(),
    pool: [],
    latestReview: null,
    ...overrides,
  };
}

async function setup(
  test: TestAuthoringItem,
  overrides: {
    replaceTestPool?: ReturnType<typeof vi.fn>;
    listBanks?: ReturnType<typeof vi.fn>;
    listCategories?: ReturnType<typeof vi.fn>;
  } = {},
) {
  const navigate = vi.fn(async () => true);
  const listTests = vi.fn(() => of({ data: [test], meta: { hasMore: false } }));
  const listBanks = overrides.listBanks ?? vi.fn(() => of({ data: [], meta: { hasMore: false } }));
  const listCategories =
    overrides.listCategories ?? vi.fn(() => of({ data: [], meta: { hasMore: false } }));
  const replaceTestPool =
    overrides.replaceTestPool ?? vi.fn(() => of(testDetailFixture({ id: test.id })));

  await TestBed.configureTestingModule({
    imports: [AssessmentTestEditorComponent],
    providers: [
      provideZonelessChangeDetection(),
      ...provideKnowhubI18n(),
      {
        provide: ActivatedRoute,
        useValue: { snapshot: { paramMap: convertToParamMap({ id: test.id }) } },
      },
      { provide: Router, useValue: { navigate } },
      {
        provide: AssessmentAuthoringApiService,
        useValue: {
          listTests,
          listBanks,
          replaceTestPool,
          patchTest: vi.fn(),
          submitTest: vi.fn(),
        },
      },
      { provide: TaxonomyApiService, useValue: { listCategories } },
    ],
  }).compileComponents();
  await TestBed.inject(ApplicationInitStatus).donePromise;
  const fixture = TestBed.createComponent(AssessmentTestEditorComponent);
  fixture.detectChanges();
  await vi.waitFor(() => expect(fixture.componentInstance.test()).not.toBeNull());
  fixture.detectChanges();
  return {
    fixture,
    host: fixture.nativeElement as HTMLElement,
    listTests,
    replaceTestPool,
  };
}

function buttonWithText(host: HTMLElement, text: string): HTMLButtonElement | undefined {
  return Array.from(host.querySelectorAll('button')).find(
    (button) => button.textContent?.trim() === text,
  );
}

afterEach(() => {
  TestBed.resetTestingModule();
});

describe('AssessmentTestEditorComponent — rejection banner', () => {
  it('shows no banner on cold open, even for a rejected test — latestReview has no read path yet', async () => {
    const { host } = await setup(testItemFixture({ status: 'rejected' }));

    expect(
      host.querySelector('[data-testid="assessment-test-editor-rejection-banner"]'),
    ).toBeNull();
  });

  it('renders the decision label, reason and date once a pool save response carries a rejected latestReview', async () => {
    const review: TestLatestReview = {
      decision: 'rejected',
      reason: 'The pool has too few short-answer questions.',
      createdAt: '2026-08-24T09:00:00.000Z',
    };
    const rejectedItem = testItemFixture({ status: 'rejected' });
    const replaceTestPool = vi.fn(() =>
      of(testDetailFixture({ id: rejectedItem.id, status: 'draft', latestReview: review })),
    );
    const { fixture, host } = await setup(rejectedItem, { replaceTestPool });

    fixture.componentInstance.selectedPoolIds.set(['q-1']);
    await fixture.componentInstance.savePool();
    fixture.detectChanges();

    const banner = host.querySelector('[data-testid="assessment-test-editor-rejection-banner"]');
    expect(banner).not.toBeNull();
    expect(
      host
        .querySelector('[data-testid="assessment-test-editor-rejection-decision"]')
        ?.textContent?.trim(),
    ).toBe(t.assessmentEditor.latestReview.decision.rejected);
    expect(
      host
        .querySelector('[data-testid="assessment-test-editor-rejection-reason"]')
        ?.textContent?.trim(),
    ).toBe(review.reason);
  });

  it('labels a changes_requested decision distinctly from a hard rejection', async () => {
    const review: TestLatestReview = {
      decision: 'changes_requested',
      reason: 'Add at least one true/false question.',
      createdAt: '2026-08-25T09:00:00.000Z',
    };
    const rejectedItem = testItemFixture({ status: 'rejected' });
    const replaceTestPool = vi.fn(() =>
      of(testDetailFixture({ id: rejectedItem.id, status: 'draft', latestReview: review })),
    );
    const { fixture, host } = await setup(rejectedItem, { replaceTestPool });

    fixture.componentInstance.selectedPoolIds.set(['q-1']);
    await fixture.componentInstance.savePool();
    fixture.detectChanges();

    expect(
      host
        .querySelector('[data-testid="assessment-test-editor-rejection-decision"]')
        ?.textContent?.trim(),
    ).toBe(t.assessmentEditor.latestReview.decision.changes_requested);
  });

  it('shows no banner when the latest decision is an approval', async () => {
    const review: TestLatestReview = {
      decision: 'approved',
      reason: null,
      createdAt: '2026-08-10T09:00:00.000Z',
    };
    const draftItem = testItemFixture({ status: 'draft' });
    const replaceTestPool = vi.fn(() =>
      of(testDetailFixture({ id: draftItem.id, status: 'draft', latestReview: review })),
    );
    const { fixture, host } = await setup(draftItem, { replaceTestPool });

    fixture.componentInstance.selectedPoolIds.set(['q-1']);
    await fixture.componentInstance.savePool();
    fixture.detectChanges();

    expect(
      host.querySelector('[data-testid="assessment-test-editor-rejection-banner"]'),
    ).toBeNull();
  });
});

describe('AssessmentTestEditorComponent — rejected test editability', () => {
  it('loads a rejected test into the editor and leaves its config controls editable', async () => {
    const { fixture, host } = await setup(testItemFixture({ status: 'rejected' }));

    expect(fixture.componentInstance.isEditable()).toBe(true);
    expect(buttonWithText(host, t.assessmentEditor.saveConfig)?.disabled).toBe(false);
  });

  it('hides the submit-for-review button for a rejected test until it is reopened', async () => {
    const { host } = await setup(testItemFixture({ status: 'rejected' }));

    expect(buttonWithText(host, t.assessmentEditor.submitTest)).toBeUndefined();
  });
});

describe('AssessmentTestEditorComponent — rejected --> draft reopen on write', () => {
  it('reopens a rejected test to draft via a pool save and surfaces the resubmit button again', async () => {
    const review: TestLatestReview = {
      decision: 'rejected',
      reason: 'Pool is too small for the configured sample size.',
      createdAt: '2026-08-24T09:00:00.000Z',
    };
    const rejectedItem = testItemFixture({ status: 'rejected' });
    const replaceTestPool = vi.fn(() =>
      of(testDetailFixture({ id: rejectedItem.id, status: 'draft', latestReview: review })),
    );
    const { fixture, host } = await setup(rejectedItem, { replaceTestPool });

    expect(buttonWithText(host, t.assessmentEditor.submitTest)).toBeUndefined();

    fixture.componentInstance.selectedPoolIds.set(['q-1']);
    await fixture.componentInstance.savePool();
    fixture.detectChanges();

    expect(replaceTestPool).toHaveBeenCalledWith(rejectedItem.id, { questionIds: ['q-1'] });
    expect(fixture.componentInstance.test()?.status).toBe('draft');
    expect(buttonWithText(host, t.assessmentEditor.submitTest)).not.toBeUndefined();
  });
});
