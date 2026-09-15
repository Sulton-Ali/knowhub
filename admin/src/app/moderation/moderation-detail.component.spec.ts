import { HttpErrorResponse } from '@angular/common/http';
import { ApplicationInitStatus, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { ActivatedRoute, convertToParamMap } from '@angular/router';
import type {
  ModerationDetailItem,
  ModerationQueueItem,
  ModerationQueueResponse,
  ModerationReview,
} from '@knowhub/contracts';
import { of, throwError } from 'rxjs';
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
  author: { id: 'author-1', displayName: 'Author One' },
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

const LIBRARY_DETAIL: ModerationDetailItem = {
  targetType: 'library_item',
  item: {
    id: 'lib-1',
    itemType: 'article',
    categoryId: 'category-1',
    submittedBy: 'author-1',
    status: 'in_review',
    url: 'https://example.com/a',
    sourceName: null,
    authorName: null,
    publishedYear: null,
    contentLocale: 'uz',
    locale: 'uz',
    translationFallback: false,
    title: 'A library submission',
    description: 'A description',
    lastCheckedAt: null,
    isReachable: null,
    createdAt: '2026-08-04T10:00:00.000Z',
    updatedAt: '2026-08-04T10:00:00.000Z',
  },
  author: { id: 'author-1', displayName: 'Author One' },
};

async function setup(options: {
  approve?: ModerationApiService['approve'];
  reject?: ModerationApiService['reject'];
  getContentDiff?: ModerationApiService['getContentDiff'];
  getQueue?: ModerationApiService['getQueue'];
  /** Defaults to resolving `LIBRARY_DETAIL` — pass a custom mock to test other shapes. */
  getDetail?: ModerationApiService['getDetail'];
  /** Defaults to a cache HIT returning `ROW` — pass `() => undefined` for a cold cache. */
  find?: ModerationQueueStore['find'];
}) {
  const store = {
    find: vi.fn(options.find ?? (() => ROW)),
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
          getQueue: options.getQueue ?? vi.fn(),
          getDetail: options.getDetail ?? vi.fn(() => of(LIBRARY_DETAIL)),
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

  it("renders the author's displayName, not the raw authorId, as visible text", async () => {
    const { fixture } = await setup({});

    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('Author One');
    expect(text).not.toContain('author-1');
  });

  it('Approve is BTN_PRIMARY and "Send decision" is BTN_DANGER (a one-step destructive submit, not the arming click of a two-step flow)', async () => {
    const { fixture } = await setup({});
    const root = fixture.nativeElement as HTMLElement;

    const approveButton = root.querySelector<HTMLButtonElement>('button[type="button"]');
    const sendDecisionButton = root.querySelector<HTMLButtonElement>('button[type="submit"]');

    expect(approveButton?.className).toContain('bg-[var(--kh-color-accent)]');
    expect(sendDecisionButton?.className).toContain('bg-[var(--kh-status-rejected-text)]');
    expect(sendDecisionButton?.className).not.toContain(
      'border-[var(--kh-status-rejected-border)]',
    );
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

  describe('full detail (GET /moderation/{targetType}/{id})', () => {
    it('fetches the detail for the resolved row and renders it', async () => {
      const getDetail = vi.fn(() =>
        of(LIBRARY_DETAIL),
      ) as unknown as ModerationApiService['getDetail'];
      const { fixture } = await setup({ getDetail });

      expect(getDetail).toHaveBeenCalledWith('library_item', 'lib-1');
      expect(fixture.componentInstance.detail()).toEqual(LIBRARY_DETAIL);
      expect(fixture.nativeElement.textContent as string).toContain('A library submission');
    });

    it('sets an error key on a detail fetch failure, without blocking the decision actions', async () => {
      const getDetail = vi.fn(() =>
        throwError(
          () =>
            new HttpErrorResponse({
              status: 404,
              error: { error: { code: 'NOT_FOUND' } },
            }),
        ),
      ) as unknown as ModerationApiService['getDetail'];
      const { fixture } = await setup({ getDetail });

      await vi.waitFor(() => expect(fixture.componentInstance.detailLoading()).toBe(false));
      fixture.detectChanges();

      expect(fixture.componentInstance.detail()).toBeNull();
      expect(fixture.componentInstance.detailErrorKey()).toBe('errors.NOT_FOUND');
      // The queue-row card and decision buttons still render — a detail fetch failure is
      // not fatal to the rest of the screen.
      expect(fixture.nativeElement.textContent as string).toContain(ROW.title);
    });
  });

  describe('cold cache (direct link / refresh — no single-item GET exists)', () => {
    it('walks a second queue page and finds the target there', async () => {
      const otherRow: ModerationQueueItem = { ...ROW, targetId: 'lib-other', title: 'Other item' };
      const getQueue = vi.fn((query: { cursor?: string }) => {
        if (!query.cursor) {
          return of({
            data: [otherRow],
            meta: { hasMore: true, nextCursor: 'cursor-2' },
          } satisfies ModerationQueueResponse);
        }
        if (query.cursor === 'cursor-2') {
          return of({ data: [ROW], meta: { hasMore: false } } satisfies ModerationQueueResponse);
        }
        throw new Error(`unexpected cursor ${query.cursor}`);
      }) as unknown as ModerationApiService['getQueue'];

      const { fixture } = await setup({ getQueue, find: () => undefined });

      await vi.waitFor(() => expect(fixture.componentInstance.item()).not.toBeNull());
      fixture.detectChanges();

      expect(getQueue).toHaveBeenCalledTimes(2);
      expect(getQueue).toHaveBeenNthCalledWith(1, {
        targetType: 'library_item',
        cursor: undefined,
      });
      expect(getQueue).toHaveBeenNthCalledWith(2, {
        targetType: 'library_item',
        cursor: 'cursor-2',
      });
      expect(fixture.componentInstance.item()).toMatchObject({ targetId: 'lib-1' });
      // Not the "no longer in the queue" message — the item WAS found, just on page 2.
      expect(fixture.nativeElement.textContent as string).toContain(ROW.title);
    });

    it('shows the reworded "could not be found" message once the queue is exhausted', async () => {
      const getQueue = vi.fn(() =>
        of({ data: [], meta: { hasMore: false } } satisfies ModerationQueueResponse),
      ) as unknown as ModerationApiService['getQueue'];

      const { fixture } = await setup({ getQueue, find: () => undefined });

      await vi.waitFor(() => expect(fixture.componentInstance.itemLoading()).toBe(false));
      fixture.detectChanges();

      expect(fixture.componentInstance.item()).toBeNull();
      // `provideKnowhubI18n()` defaults to `uz`. The message stays honest that "decided"
      // is only one possibility, not the only one, after the queue is exhausted.
      expect(fixture.nativeElement.textContent as string).toContain(
        'Bu element navbatda topilmadi',
      );
    });

    it('stops paging as soon as meta.hasMore is false, without requesting a further page', async () => {
      const otherRow: ModerationQueueItem = { ...ROW, targetId: 'lib-other', title: 'Other item' };
      const getQueue = vi.fn(() =>
        of({ data: [otherRow], meta: { hasMore: false } } satisfies ModerationQueueResponse),
      ) as unknown as ModerationApiService['getQueue'];

      const { fixture } = await setup({ getQueue, find: () => undefined });

      await vi.waitFor(() => expect(fixture.componentInstance.itemLoading()).toBe(false));

      expect(getQueue).toHaveBeenCalledTimes(1);
      expect(fixture.componentInstance.item()).toBeNull();
    });
  });
});
