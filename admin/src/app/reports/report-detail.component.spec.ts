import { HttpErrorResponse } from '@angular/common/http';
import { ApplicationInitStatus, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { ActivatedRoute, convertToParamMap } from '@angular/router';
import type { Report, ReportsResponse } from '@knowhub/contracts';
import { of, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';

import { provideKnowhubI18n } from '../i18n/provide-knowhub-i18n';
import { ReportDetailComponent } from './report-detail.component';
import { ReportsApiService } from './reports-api.service';
import { ReportsStore } from './reports-store.service';

const ROW: Report = {
  id: 'report-1',
  reporterId: 'user-1',
  targetType: 'library_item',
  targetId: 'target-1',
  reason: 'broken link',
  details: 'The link returns a 404.',
  status: 'open',
  resolvedBy: null,
  resolvedAt: null,
  createdAt: '2026-08-04T10:00:00.000Z',
};

async function setup(options: {
  resolve?: ReportsApiService['resolve'];
  getReports?: ReportsApiService['getReports'];
  find?: ReportsStore['find'];
}) {
  const store = {
    find: vi.fn(options.find ?? (() => ROW)),
    put: vi.fn(),
  };
  await TestBed.configureTestingModule({
    imports: [ReportDetailComponent],
    providers: [
      provideZonelessChangeDetection(),
      provideNoopAnimations(),
      ...provideKnowhubI18n(),
      {
        provide: ActivatedRoute,
        useValue: { snapshot: { paramMap: convertToParamMap({ id: 'report-1' }) } },
      },
      {
        provide: ReportsApiService,
        useValue: {
          resolve: options.resolve ?? vi.fn(),
          getReports: options.getReports ?? vi.fn(),
        },
      },
      { provide: ReportsStore, useValue: store },
    ],
  }).compileComponents();
  await TestBed.inject(ApplicationInitStatus).donePromise;
  const fixture = TestBed.createComponent(ReportDetailComponent);
  fixture.detectChanges();
  return { fixture, store };
}

describe('ReportDetailComponent', () => {
  it('reads the row from the store cache (no single-item GET exists)', async () => {
    const { fixture, store } = await setup({});

    expect(store.find).toHaveBeenCalledWith('report-1');
    expect(fixture.componentInstance.item()).toMatchObject({ id: 'report-1' });
  });

  it("resolve(row, 'resolved') calls the API with { status: 'resolved' }", async () => {
    const resolve = vi.fn(() =>
      of({ ...ROW, status: 'resolved' } satisfies Report),
    ) as unknown as ReportsApiService['resolve'];
    const { fixture } = await setup({ resolve });

    fixture.componentInstance.resolve(ROW, 'resolved');
    fixture.detectChanges();

    expect(resolve).toHaveBeenCalledWith('report-1', { status: 'resolved' });
    expect(fixture.componentInstance.resolved()).toBe('resolved');
  });

  it("resolve(row, 'dismissed') calls the API with { status: 'dismissed' }", async () => {
    const resolve = vi.fn(() =>
      of({ ...ROW, status: 'dismissed' } satisfies Report),
    ) as unknown as ReportsApiService['resolve'];
    const { fixture } = await setup({ resolve });

    fixture.componentInstance.resolve(ROW, 'dismissed');
    fixture.detectChanges();

    expect(resolve).toHaveBeenCalledWith('report-1', { status: 'dismissed' });
    expect(fixture.componentInstance.resolved()).toBe('dismissed');
  });

  it('surfaces ALREADY_DECIDED translated on a resolve error', async () => {
    const resolve = vi.fn(() =>
      throwError(
        () =>
          new HttpErrorResponse({ status: 409, error: { error: { code: 'ALREADY_DECIDED' } } }),
      ),
    ) as unknown as ReportsApiService['resolve'];
    const { fixture } = await setup({ resolve });

    fixture.componentInstance.resolve(ROW, 'resolved');
    fixture.detectChanges();

    expect(fixture.componentInstance.resolveErrorKey()).toBe('errors.ALREADY_DECIDED');
  });

  describe('cold cache (direct link / refresh — no single-item GET exists)', () => {
    it('walks a second list page and finds the target there', async () => {
      const otherRow: Report = { ...ROW, id: 'report-other' };
      const getReports = vi.fn((query: { cursor?: string }) => {
        if (!query.cursor) {
          return of({
            data: [otherRow],
            meta: { hasMore: true, nextCursor: 'cursor-2' },
          } satisfies ReportsResponse);
        }
        if (query.cursor === 'cursor-2') {
          return of({ data: [ROW], meta: { hasMore: false } } satisfies ReportsResponse);
        }
        throw new Error(`unexpected cursor ${query.cursor}`);
      }) as unknown as ReportsApiService['getReports'];

      const { fixture } = await setup({ getReports, find: () => undefined });

      await vi.waitFor(() => expect(fixture.componentInstance.item()).not.toBeNull());

      expect(getReports).toHaveBeenCalledTimes(2);
      expect(fixture.componentInstance.item()).toMatchObject({ id: 'report-1' });
    });

    it('shows the "could not be found" message once the list is exhausted', async () => {
      const getReports = vi.fn(() =>
        of({ data: [], meta: { hasMore: false } } satisfies ReportsResponse),
      ) as unknown as ReportsApiService['getReports'];

      const { fixture } = await setup({ getReports, find: () => undefined });

      await vi.waitFor(() => expect(fixture.componentInstance.itemLoading()).toBe(false));
      fixture.detectChanges();

      expect(fixture.componentInstance.item()).toBeNull();
    });
  });
});
