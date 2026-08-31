import { ApplicationInitStatus, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, Router } from '@angular/router';
import type { TestAuthoringItem } from '@knowhub/contracts';
import { EMPTY, of } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { AssessmentAuthoringApiService } from '../../api/assessment-authoring-api.service';
import { provideKnowhubI18n } from '../../i18n/provide-knowhub-i18n';
import { AssessmentTestsMineComponent } from './assessment-tests-mine.component';

type MineRow = {
  id: string;
  status: TestAuthoringItem['status'];
  questionCount: number;
  originalLocale: string;
  translations: { locale: string; title: string }[];
};

function rowFixture(overrides: Partial<MineRow> = {}): MineRow {
  return {
    id: '0192b2e0-0000-7000-8000-000000000f01',
    status: 'draft',
    questionCount: 20,
    originalLocale: 'uz',
    translations: [{ locale: 'uz', title: 'Test 1' }],
    ...overrides,
  };
}

async function setup(rows: MineRow[]) {
  const listTests = vi.fn(() => of({ data: rows, meta: { hasMore: false } }));
  // Enough of `Router` for `RouterLink` to compute a real `href` (mirrors
  // `take-attempt.component.spec.ts`'s `routerStub`) — needed to assert the widened
  // edit-link gate as rendered markup rather than as intent.
  const routerStub = {
    navigate: vi.fn(async () => true),
    events: EMPTY,
    createUrlTree: (commands: unknown[]) => commands,
    serializeUrl: (commands: unknown[]) =>
      '/' +
      commands
        .map(String)
        .flatMap((part) => part.split('/'))
        .filter((part) => part.length > 0)
        .join('/'),
  };

  await TestBed.configureTestingModule({
    imports: [AssessmentTestsMineComponent],
    providers: [
      provideZonelessChangeDetection(),
      ...provideKnowhubI18n(),
      { provide: Router, useValue: routerStub },
      {
        provide: ActivatedRoute,
        useValue: { snapshot: { paramMap: convertToParamMap({}) } },
      },
      { provide: AssessmentAuthoringApiService, useValue: { listTests } },
    ],
  }).compileComponents();
  await TestBed.inject(ApplicationInitStatus).donePromise;
  const fixture = TestBed.createComponent(AssessmentTestsMineComponent);
  fixture.detectChanges();
  await vi.waitFor(() => expect(fixture.componentInstance.loading()).toBe(false));
  fixture.detectChanges();
  return { host: fixture.nativeElement as HTMLElement };
}

afterEach(() => {
  TestBed.resetTestingModule();
});

describe('AssessmentTestsMineComponent — rejected reachability', () => {
  it('shows an edit link for a rejected test, not just a draft one', async () => {
    const { host } = await setup([rowFixture({ status: 'rejected' })]);

    const link = host.querySelector('a[href*="/edit"]');
    expect(link).not.toBeNull();
  });

  it('still shows an edit link for a draft test (unchanged behaviour)', async () => {
    const { host } = await setup([rowFixture({ status: 'draft' })]);

    expect(host.querySelector('a[href*="/edit"]')).not.toBeNull();
  });

  it('hides the edit link for a published test', async () => {
    const { host } = await setup([rowFixture({ status: 'published' })]);

    expect(host.querySelector('a[href*="/edit"]')).toBeNull();
  });

  it('hides the edit link for a test still in_review', async () => {
    const { host } = await setup([rowFixture({ status: 'in_review' })]);

    expect(host.querySelector('a[href*="/edit"]')).toBeNull();
  });
});
