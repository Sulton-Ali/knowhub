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
    const getReports = vi.fn(
      (): ReturnType<ReportsApiService['getReports']> =>
        of({ data: [ROW], meta: { hasMore: false } } satisfies ReportsResponse),
    ) as unknown as ReportsApiService['getReports'];
    const fixture = await setup(getReports);

    await vi.waitFor(() => expect(fixture.componentInstance.items().length).toBe(1));
    fixture.detectChanges();

    expect(getReports).toHaveBeenCalledWith({ status: 'open' });
    expect(fixture.nativeElement.textContent as string).toContain('spam content');
  });

  it('re-fetches filtered by status when the filter changes', async () => {
    const getReports = vi.fn(
      (): ReturnType<ReportsApiService['getReports']> =>
        of({ data: [ROW], meta: { hasMore: false } } satisfies ReportsResponse),
    ) as unknown as ReportsApiService['getReports'];
    const fixture = await setup(getReports);
    await vi.waitFor(() => expect(getReports).toHaveBeenCalledTimes(1));

    fixture.componentInstance.onFilterChange('resolved');
    fixture.detectChanges();

    await vi.waitFor(() => expect(getReports).toHaveBeenCalledTimes(2));
    expect(getReports).toHaveBeenNthCalledWith(2, { status: 'resolved' });
  });

  it('shows the empty state when there are no reports', async () => {
    const getReports = vi.fn(
      (): ReturnType<ReportsApiService['getReports']> =>
        of({ data: [], meta: { hasMore: false } } satisfies ReportsResponse),
    ) as unknown as ReportsApiService['getReports'];
    const fixture = await setup(getReports);

    await vi.waitFor(() => expect(fixture.componentInstance.loading()).toBe(false));
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent as string).toContain(
      'Bu filtrga mos shikoyat yoʻq.',
    );
  });
});
