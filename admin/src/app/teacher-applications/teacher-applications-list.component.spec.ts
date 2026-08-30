import { ApplicationInitStatus, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import type { TeacherApplication, TeacherApplicationsResponse } from '@knowhub/contracts';
import { of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';

import { provideKnowhubI18n } from '../i18n/provide-knowhub-i18n';
import { TeacherApplicationsApiService } from './teacher-applications-api.service';
import { TeacherApplicationsListComponent } from './teacher-applications-list.component';
import { TeacherApplicationsStore } from './teacher-applications-store.service';

const ROW: TeacherApplication = {
  id: 'app-1',
  userId: 'user-1',
  motivation: 'motivation',
  credentials: 'credentials',
  subjectIds: [],
  status: 'pending',
  reviewedBy: null,
  reviewedAt: null,
  reason: null,
  createdAt: '2026-08-04T10:00:00.000Z',
};

async function setup(getApplications: TeacherApplicationsApiService['getApplications']) {
  await TestBed.configureTestingModule({
    imports: [TeacherApplicationsListComponent],
    providers: [
      provideZonelessChangeDetection(),
      provideRouter([]),
      provideNoopAnimations(),
      ...provideKnowhubI18n(),
      { provide: TeacherApplicationsApiService, useValue: { getApplications } },
      TeacherApplicationsStore,
    ],
  }).compileComponents();
  await TestBed.inject(ApplicationInitStatus).donePromise;
  const fixture = TestBed.createComponent(TeacherApplicationsListComponent);
  fixture.detectChanges();
  return fixture;
}

describe('TeacherApplicationsListComponent', () => {
  it('renders rows returned by GET /moderation/applications', async () => {
    const getApplications = vi.fn(
      (): ReturnType<TeacherApplicationsApiService['getApplications']> =>
        of({ data: [ROW], meta: { hasMore: false } } satisfies TeacherApplicationsResponse),
    ) as unknown as TeacherApplicationsApiService['getApplications'];
    const fixture = await setup(getApplications);

    await vi.waitFor(() => expect(fixture.componentInstance.items().length).toBe(1));
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent as string).toContain('user-1');
  });

  it('re-fetches filtered by status when the filter changes', async () => {
    const getApplications = vi.fn(
      (): ReturnType<TeacherApplicationsApiService['getApplications']> =>
        of({ data: [ROW], meta: { hasMore: false } } satisfies TeacherApplicationsResponse),
    ) as unknown as TeacherApplicationsApiService['getApplications'];
    const fixture = await setup(getApplications);
    await vi.waitFor(() => expect(getApplications).toHaveBeenCalledTimes(1));
    expect(getApplications).toHaveBeenNthCalledWith(1, { status: undefined });

    fixture.componentInstance.onFilterChange('rejected');
    fixture.detectChanges();

    await vi.waitFor(() => expect(getApplications).toHaveBeenCalledTimes(2));
    expect(getApplications).toHaveBeenNthCalledWith(2, { status: 'rejected' });
  });

  it('shows the empty state when there are no applications', async () => {
    const getApplications = vi.fn(
      (): ReturnType<TeacherApplicationsApiService['getApplications']> =>
        of({ data: [], meta: { hasMore: false } } satisfies TeacherApplicationsResponse),
    ) as unknown as TeacherApplicationsApiService['getApplications'];
    const fixture = await setup(getApplications);

    await vi.waitFor(() => expect(fixture.componentInstance.loading()).toBe(false));
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent as string).toContain(
      'Bu filtrga mos ariza yoʻq.',
    );
  });
});
