import { ApplicationInitStatus, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import type { ModerationQueueItem, ModerationQueueResponse } from '@knowhub/contracts';
import { of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';

import { provideKnowhubI18n } from '../i18n/provide-knowhub-i18n';
import { ModerationApiService } from './moderation-api.service';
import { ModerationQueueComponent } from './moderation-queue.component';
import { ModerationQueueStore } from './moderation-queue-store.service';

const CONTENT_ROW: ModerationQueueItem = {
  targetType: 'content',
  targetId: 'c1',
  title: 'A content submission',
  locale: 'uz',
  authorId: 'author-1',
  author: { id: 'author-1', displayName: 'Author One' },
  submittedAt: '2026-08-04T10:00:00.000Z',
  revisionNo: null,
};

const TEST_ROW: ModerationQueueItem = {
  targetType: 'test',
  targetId: 't1',
  title: 'A test submission',
  locale: 'uz',
  authorId: 'author-2',
  author: { id: 'author-2', displayName: 'Author Two' },
  submittedAt: '2026-08-04T11:00:00.000Z',
  revisionNo: null,
};

async function setup(getQueue: ModerationApiService['getQueue']) {
  await TestBed.configureTestingModule({
    imports: [ModerationQueueComponent],
    providers: [
      provideZonelessChangeDetection(),
      provideRouter([]),
      provideNoopAnimations(),
      ...provideKnowhubI18n(),
      { provide: ModerationApiService, useValue: { getQueue } },
      ModerationQueueStore,
    ],
  }).compileComponents();
  await TestBed.inject(ApplicationInitStatus).donePromise;
  const fixture = TestBed.createComponent(ModerationQueueComponent);
  fixture.detectChanges();
  return fixture;
}

describe('ModerationQueueComponent', () => {
  it('renders rows returned by GET /moderation/queue', async () => {
    const getQueue = vi.fn((): ReturnType<ModerationApiService['getQueue']> =>
      of({
        data: [CONTENT_ROW, TEST_ROW],
        meta: { hasMore: false },
      } satisfies ModerationQueueResponse),
    ) as unknown as ModerationApiService['getQueue'];
    const fixture = await setup(getQueue);

    await vi.waitFor(() => expect(fixture.componentInstance.items().length).toBe(2));
    fixture.detectChanges();

    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('A content submission');
    expect(text).toContain('A test submission');
    expect(text).toContain('Author One');
    expect(text).toContain('Author Two');
    expect(text).not.toContain('author-1');
    expect(text).not.toContain('author-2');

    const scroller = (fixture.nativeElement as HTMLElement).querySelector('[data-table-scroll]');
    expect(scroller?.className).toContain('overflow-x-auto');
    expect(scroller?.querySelector(':scope > div')?.className).toMatch(/min-w-\[/);
  });

  it('re-fetches filtered by the selected targetType when the filter changes', async () => {
    const getQueue = vi.fn((): ReturnType<ModerationApiService['getQueue']> =>
      of({ data: [CONTENT_ROW], meta: { hasMore: false } } satisfies ModerationQueueResponse),
    ) as unknown as ModerationApiService['getQueue'];
    const fixture = await setup(getQueue);
    await vi.waitFor(() => expect(getQueue).toHaveBeenCalledTimes(1));
    expect(getQueue).toHaveBeenNthCalledWith(1, { targetType: undefined });

    fixture.componentInstance.onFilterChange('content');
    fixture.detectChanges();

    await vi.waitFor(() => expect(getQueue).toHaveBeenCalledTimes(2));
    expect(getQueue).toHaveBeenNthCalledWith(2, { targetType: 'content' });
  });

  it('shows the empty state when the queue has no rows', async () => {
    const getQueue = vi.fn((): ReturnType<ModerationApiService['getQueue']> =>
      of({ data: [], meta: { hasMore: false } } satisfies ModerationQueueResponse),
    ) as unknown as ModerationApiService['getQueue'];
    const fixture = await setup(getQueue);

    await vi.waitFor(() => expect(fixture.componentInstance.loading()).toBe(false));
    fixture.detectChanges();

    // `provideKnowhubI18n()` defaults to `uz` (`common.appName` etc. all render in `uz`).
    expect(fixture.nativeElement.textContent as string).toContain('Navbat boʻsh.');
  });
});
