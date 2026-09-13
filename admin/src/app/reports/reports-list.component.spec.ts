import { ApplicationInitStatus, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import type { Report, ReportsResponse } from '@knowhub/contracts';
import { of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';

import { provideKnowhubI18n } from '../i18n/provide-knowhub-i18n';
import { ReportsApiService } from './reports-api.service';
import { ReportsListComponent } from './reports-list.component';
import { ReportsStore } from './reports-store.service';

const ROW: Report = {
  id: 'report-1',
  reporterId: 'user-1',
  targetType: 'content',
  targetId: 'target-1',
  reason: 'spam content',
  details: null,
  status: 'open',
  resolvedBy: null,
  resolvedAt: null,
  createdAt: '2026-08-04T10:00:00.000Z',
};

async function setup(getReports: ReportsApiService['getReports']) {
  await TestBed.configureTestingModule({
    imports: [ReportsListComponent],
    providers: [
      provideZonelessChangeDetection(),
      provideRouter([]),
      provideNoopAnimations(),
      ...provideKnowhubI18n(),
      { provide: ReportsApiService, useValue: { getReports } },
      ReportsStore,
    ],
  }).compileComponents();
  await TestBed.inject(ApplicationInitStatus).donePromise;
  const fixture = TestBed.createComponent(ReportsListComponent);
  fixture.detectChanges();
  return fixture;
}

describe('ReportsListComponent', () => {
  it('renders rows returned by GET /moderation/reports, defaulting to status=open', async () => {
    const getReports = vi.fn((): ReturnType<ReportsApiService['getReports']> =>
      of({ data: [ROW], meta: { hasMore: false } } satisfies ReportsResponse),
    ) as unknown as ReportsApiService['getReports'];
    const fixture = await setup(getReports);

    await vi.waitFor(() => expect(fixture.componentInstance.items().length).toBe(1));
    fixture.detectChanges();

    expect(getReports).toHaveBeenCalledWith({ status: 'open', targetType: undefined });
    expect(fixture.nativeElement.textContent as string).toContain('spam content');

    const scroller = (fixture.nativeElement as HTMLElement).querySelector('[data-table-scroll]');
    expect(scroller?.className).toContain('overflow-x-auto');
    expect(scroller?.querySelector(':scope > div')?.className).toMatch(/min-w-\[/);
  });

  it('re-fetches filtered by status when the status filter changes, resetting pagination', async () => {
    const getReports = vi.fn((): ReturnType<ReportsApiService['getReports']> =>
      of({ data: [ROW], meta: { hasMore: true, nextCursor: 'c1' } } satisfies ReportsResponse),
    ) as unknown as ReportsApiService['getReports'];
    const fixture = await setup(getReports);
    await vi.waitFor(() => expect(getReports).toHaveBeenCalledTimes(1));
    expect(fixture.componentInstance.hasMore()).toBe(true);

    fixture.componentInstance.onFilterChange('resolved');
    fixture.detectChanges();

    await vi.waitFor(() => expect(getReports).toHaveBeenCalledTimes(2));
    expect(getReports).toHaveBeenNthCalledWith(2, { status: 'resolved', targetType: undefined });
    expect(fixture.componentInstance.items().length).toBe(1);
  });

  it('re-fetches filtered by targetType when the target type filter changes, resetting pagination', async () => {
    const getReports = vi.fn((): ReturnType<ReportsApiService['getReports']> =>
      of({ data: [ROW], meta: { hasMore: true, nextCursor: 'c1' } } satisfies ReportsResponse),
    ) as unknown as ReportsApiService['getReports'];
    const fixture = await setup(getReports);
    await vi.waitFor(() => expect(getReports).toHaveBeenCalledTimes(1));
    expect(getReports).toHaveBeenNthCalledWith(1, { status: 'open', targetType: undefined });

    fixture.componentInstance.onTargetTypeFilterChange('library_item');
    fixture.detectChanges();

    await vi.waitFor(() => expect(getReports).toHaveBeenCalledTimes(2));
    expect(getReports).toHaveBeenNthCalledWith(2, { status: 'open', targetType: 'library_item' });
  });

  it('combines the status and targetType filters in one request', async () => {
    const getReports = vi.fn((): ReturnType<ReportsApiService['getReports']> =>
      of({ data: [ROW], meta: { hasMore: false } } satisfies ReportsResponse),
    ) as unknown as ReportsApiService['getReports'];
    const fixture = await setup(getReports);
    await vi.waitFor(() => expect(getReports).toHaveBeenCalledTimes(1));

    fixture.componentInstance.onFilterChange('dismissed');
    fixture.componentInstance.onTargetTypeFilterChange('test');
    fixture.detectChanges();

    await vi.waitFor(() => expect(getReports).toHaveBeenCalledTimes(3));
    expect(getReports).toHaveBeenNthCalledWith(3, { status: 'dismissed', targetType: 'test' });
  });

  it('includes the current targetType filter on loadMore()', async () => {
    const getReports = vi.fn((query: { cursor?: string }) => {
      if (!query.cursor) {
        return of({
          data: [ROW],
          meta: { hasMore: true, nextCursor: 'cursor-2' },
        } satisfies ReportsResponse);
      }
      return of({ data: [ROW], meta: { hasMore: false } } satisfies ReportsResponse);
    }) as unknown as ReportsApiService['getReports'];
    const fixture = await setup(getReports);
    await vi.waitFor(() => expect(getReports).toHaveBeenCalledTimes(1));

    fixture.componentInstance.onTargetTypeFilterChange('path');
    fixture.detectChanges();
    await vi.waitFor(() => expect(getReports).toHaveBeenCalledTimes(2));

    fixture.componentInstance.loadMore();
    fixture.detectChanges();

    await vi.waitFor(() => expect(getReports).toHaveBeenCalledTimes(3));
    expect(getReports).toHaveBeenNthCalledWith(3, {
      status: 'open',
      targetType: 'path',
      cursor: 'cursor-2',
    });
  });

  it('shows the empty state when there are no reports', async () => {
    const getReports = vi.fn((): ReturnType<ReportsApiService['getReports']> =>
      of({ data: [], meta: { hasMore: false } } satisfies ReportsResponse),
    ) as unknown as ReportsApiService['getReports'];
    const fixture = await setup(getReports);

    await vi.waitFor(() => expect(fixture.componentInstance.loading()).toBe(false));
    fixture.detectChanges();

    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('Bu filtrga mos shikoyat yoʻq.');
    expect(text).toContain('Foydalanuvchilar yuborgan shikoyatlar shu yerda koʻrinadi.');
  });
});
