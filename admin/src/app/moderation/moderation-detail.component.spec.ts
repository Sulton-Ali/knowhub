import { ApplicationInitStatus, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { ActivatedRoute, convertToParamMap } from '@angular/router';
import type { ModerationQueueItem, ModerationReview } from '@knowhub/contracts';
import { of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';

import { provideKnowhubI18n } from '../i18n/provide-knowhub-i18n';
import { ModerationApiService } from './moderation-api.service';
import { ModerationDetailComponent } from './moderation-detail.component';
import { ModerationQueueStore } from './moderation-queue-store.service';

const ROW: ModerationQueueItem = {
  targetType: 'library_item',
  targetId: 'lib-1',
  title: 'A library submission',
  locale: 'uz',
  authorId: 'author-1',
  submittedAt: '2026-08-04T10:00:00.000Z',
  revisionNo: null,
};

function review(overrides: Partial<ModerationReview> = {}): ModerationReview {
  return {
    id: 'review-1',
    targetType: 'library_item',
    targetId: 'lib-1',
    revisionNo: null,
    reviewerId: 'moderator-1',
    decision: 'approved',
    reason: null,
    createdAt: '2026-08-04T10:05:00.000Z',
    ...overrides,
  };
}

async function setup(options: {
  approve?: ModerationApiService['approve'];
  reject?: ModerationApiService['reject'];
  getContentDiff?: ModerationApiService['getContentDiff'];
}) {
  const store = {
    find: vi.fn(() => ROW),
    put: vi.fn(),
    remove: vi.fn(),
  };
  await TestBed.configureTestingModule({
    imports: [ModerationDetailComponent],
    providers: [
      provideZonelessChangeDetection(),
      provideNoopAnimations(),
      ...provideKnowhubI18n(),
      {
        provide: ActivatedRoute,
        useValue: {
          snapshot: {
            paramMap: convertToParamMap({ targetType: 'library_item', targetId: 'lib-1' }),
          },
        },
      },
      {
        provide: ModerationApiService,
        useValue: {
          approve: options.approve ?? vi.fn(),
          reject: options.reject ?? vi.fn(),
          getContentDiff: options.getContentDiff ?? vi.fn(),
        },
      },
      { provide: ModerationQueueStore, useValue: store },
    ],
  }).compileComponents();
  await TestBed.inject(ApplicationInitStatus).donePromise;
  const fixture = TestBed.createComponent(ModerationDetailComponent);
  fixture.detectChanges();
  return { fixture, store };
}

describe('ModerationDetailComponent', () => {
  it('reads the row from the queue store cache (no single-item GET exists)', async () => {
    const { fixture, store } = await setup({});

    expect(store.find).toHaveBeenCalledWith('library_item', 'lib-1');
    expect(fixture.componentInstance.item()).toMatchObject({ targetId: 'lib-1', title: ROW.title });
  });

  it("approve() calls the API with the row's targetType/targetId and clears the cache entry", async () => {
    const approve = vi.fn(() =>
      of(review({ decision: 'approved' })),
    ) as unknown as ModerationApiService['approve'];
    const { fixture, store } = await setup({ approve });

    fixture.componentInstance.approve(ROW);
    fixture.detectChanges();

    expect(approve).toHaveBeenCalledWith('library_item', 'lib-1');
    expect(store.remove).toHaveBeenCalledWith('library_item', 'lib-1');
    expect(fixture.componentInstance.decided()).toMatchObject({ decision: 'approved' });
  });

  it('blocks reject() when the reason is shorter than 10 trimmed characters', async () => {
    const reject = vi.fn() as unknown as ModerationApiService['reject'];
    const { fixture } = await setup({ reject });

    fixture.componentInstance.rejectForm.controls.reason.setValue('short');
    fixture.componentInstance.reject(ROW);
    fixture.detectChanges();

    expect(reject).not.toHaveBeenCalled();
    expect(fixture.componentInstance.rejectForm.invalid).toBe(true);
  });

  it('blocks reject() when the reason is only whitespace padding to 10 characters', async () => {
    const reject = vi.fn() as unknown as ModerationApiService['reject'];
    const { fixture } = await setup({ reject });

    fixture.componentInstance.rejectForm.controls.reason.setValue('   short  ');
    fixture.componentInstance.reject(ROW);

    expect(reject).not.toHaveBeenCalled();
  });

  it('reject() calls the API with the reason and decision once the form is valid', async () => {
    const reject = vi.fn(() =>
      of(review({ decision: 'rejected', reason: 'needs more sources' })),
    ) as unknown as ModerationApiService['reject'];
    const { fixture, store } = await setup({ reject });

    fixture.componentInstance.rejectForm.controls.reason.setValue('needs more sources');
    fixture.componentInstance.reject(ROW);
    fixture.detectChanges();

    expect(reject).toHaveBeenCalledWith('library_item', 'lib-1', {
      reason: 'needs more sources',
      decision: 'rejected',
    });
    expect(store.remove).toHaveBeenCalledWith('library_item', 'lib-1');
    expect(fixture.componentInstance.decided()).toMatchObject({ decision: 'rejected' });
  });

  it('sends "changes_requested" when that radio option is selected', async () => {
    const reject = vi.fn(() =>
      of(review({ decision: 'changes_requested', reason: 'please add a source' })),
    ) as unknown as ModerationApiService['reject'];
    const { fixture } = await setup({ reject });

    fixture.componentInstance.rejectForm.controls.reason.setValue('please add a source');
    fixture.componentInstance.rejectForm.controls.decision.setValue('changes_requested');
    fixture.componentInstance.reject(ROW);

    expect(reject).toHaveBeenCalledWith('library_item', 'lib-1', {
      reason: 'please add a source',
      decision: 'changes_requested',
    });
  });

  it('does not fetch a content diff for a non-content target type', async () => {
    const getContentDiff = vi.fn() as unknown as ModerationApiService['getContentDiff'];
    await setup({ getContentDiff });

    expect(getContentDiff).not.toHaveBeenCalled();
  });
});
