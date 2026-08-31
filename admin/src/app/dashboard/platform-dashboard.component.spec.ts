import { HttpErrorResponse } from '@angular/common/http';
import { ApplicationInitStatus, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { AdminStatsResponse } from '@knowhub/contracts';
import { of, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';

import { provideKnowhubI18n } from '../i18n/provide-knowhub-i18n';
import { DashboardApiService } from './dashboard-api.service';
import { PlatformDashboardComponent } from './platform-dashboard.component';

const STATS: AdminStatsResponse = {
  users: { total: 42, students: 30, teachers: 12 },
  content: { published: 8, inReview: 3 },
  attempts: { graded: 100, passed: 60, passRatePercent: 60 },
  moderationQueueDepth: 5,
  computedAt: '2026-08-30T10:00:00.000Z',
};

async function setup(getStats: DashboardApiService['getStats']) {
  await TestBed.configureTestingModule({
    imports: [PlatformDashboardComponent],
    providers: [
      provideZonelessChangeDetection(),
      provideRouter([]),
      ...provideKnowhubI18n(),
      { provide: DashboardApiService, useValue: { getStats } },
    ],
  }).compileComponents();
  await TestBed.inject(ApplicationInitStatus).donePromise;
  const fixture = TestBed.createComponent(PlatformDashboardComponent);
  fixture.detectChanges();
  return fixture;
}

describe('PlatformDashboardComponent', () => {
  it('renders GET /admin/stats fields as stat cards', async () => {
    const getStats = vi.fn((): ReturnType<DashboardApiService['getStats']> =>
      of(STATS),
    ) as unknown as DashboardApiService['getStats'];
    const fixture = await setup(getStats);

    await vi.waitFor(() => expect(fixture.componentInstance.stats()).not.toBeNull());
    fixture.detectChanges();

    expect(getStats).toHaveBeenCalledTimes(1);
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('[data-stat="users-total"]')?.textContent?.trim()).toBe('42');
    expect(root.querySelector('[data-stat="content-published"]')?.textContent?.trim()).toBe('8');
    expect(root.querySelector('[data-stat="attempts-graded"]')?.textContent?.trim()).toBe('100');
    expect(root.querySelector('[data-stat="attempts-pass-rate"]')?.textContent).toContain('60%');
    expect(root.querySelector('[data-stat="queue-depth"]')?.textContent?.trim()).toBe('5');
    expect(root.querySelector('[data-stat="review-prompt-body"]')?.textContent).toContain('5');
    expect(root.querySelector('a[routerLink="/moderation"]')).not.toBeNull();
  });

  it('renders an em dash, not 0%, for a null passRatePercent', async () => {
    const zeroAttempts: AdminStatsResponse = {
      ...STATS,
      attempts: { graded: 0, passed: 0, passRatePercent: null },
    };
    const getStats = vi.fn((): ReturnType<DashboardApiService['getStats']> =>
      of(zeroAttempts),
    ) as unknown as DashboardApiService['getStats'];
    const fixture = await setup(getStats);

    await vi.waitFor(() => expect(fixture.componentInstance.stats()).not.toBeNull());
    fixture.detectChanges();

    const cell = fixture.nativeElement.querySelector('[data-stat="attempts-pass-rate"]');
    expect(cell?.textContent).toContain('—');
    expect(cell?.textContent).not.toContain('0%');
  });

  it('refetches on refresh(), re-using the same call', async () => {
    const getStats = vi.fn((): ReturnType<DashboardApiService['getStats']> =>
      of(STATS),
    ) as unknown as DashboardApiService['getStats'];
    const fixture = await setup(getStats);
    await vi.waitFor(() => expect(getStats).toHaveBeenCalledTimes(1));

    fixture.componentInstance.refresh();
    fixture.detectChanges();

    await vi.waitFor(() => expect(getStats).toHaveBeenCalledTimes(2));
  });

  it('shows a translated error banner when the fetch fails', async () => {
    const getStats = vi.fn(() =>
      throwError(
        () => new HttpErrorResponse({ status: 403, error: { error: { code: 'ACCESS_DENIED' } } }),
      ),
    ) as unknown as DashboardApiService['getStats'];
    const fixture = await setup(getStats);

    await vi.waitFor(() =>
      expect(fixture.componentInstance.errorKey()).toBe('errors.ACCESS_DENIED'),
    );
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent as string).toContain('Kirish huquqi yoʻq.');
  });
});
