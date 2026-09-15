import { HttpErrorResponse } from '@angular/common/http';
import { ApplicationInitStatus, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { ActivatedRoute, convertToParamMap } from '@angular/router';
import { TranslocoService } from '@jsverse/transloco';
import type { TeacherApplication, TeacherApplicationsResponse } from '@knowhub/contracts';
import { of, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';

import { provideKnowhubI18n } from '../i18n/provide-knowhub-i18n';
import { TeacherApplicationDetailComponent } from './teacher-application-detail.component';
import { TeacherApplicationsApiService } from './teacher-applications-api.service';
import { TeacherApplicationsStore } from './teacher-applications-store.service';
import {
  TeacherApplicationSubjectsService,
  type SubjectDisplayItem,
} from './teacher-application-subjects.service';

const ROW: TeacherApplication = {
  id: 'app-1',
  userId: 'user-1',
  applicant: { id: 'user-1', displayName: 'User One' },
  motivation: 'I want to teach.',
  credentials: 'BSc Physics.',
  subjectIds: [],
  status: 'pending',
  reviewedBy: null,
  reviewedAt: null,
  reason: null,
  createdAt: '2026-08-04T10:00:00.000Z',
};

async function setup(options: {
  decide?: TeacherApplicationsApiService['decide'];
  getApplications?: TeacherApplicationsApiService['getApplications'];
  find?: TeacherApplicationsStore['find'];
  resolveSubjects?: TeacherApplicationSubjectsService['resolveSubjects'];
}) {
  const store = {
    find: vi.fn(options.find ?? (() => ROW)),
    put: vi.fn(),
  };
  const subjectsApi = {
    resolveSubjects:
      options.resolveSubjects ??
      vi.fn((subjectIds: readonly string[]) =>
        of(subjectIds.map((id): SubjectDisplayItem => ({ id, name: null }))),
      ),
  };
  await TestBed.configureTestingModule({
    imports: [TeacherApplicationDetailComponent],
    providers: [
      provideZonelessChangeDetection(),
      provideNoopAnimations(),
      ...provideKnowhubI18n(),
      {
        provide: ActivatedRoute,
        useValue: { snapshot: { paramMap: convertToParamMap({ id: 'app-1' }) } },
      },
      {
        provide: TeacherApplicationsApiService,
        useValue: {
          decide: options.decide ?? vi.fn(),
          getApplications: options.getApplications ?? vi.fn(),
        },
      },
      { provide: TeacherApplicationsStore, useValue: store },
      { provide: TeacherApplicationSubjectsService, useValue: subjectsApi },
    ],
  }).compileComponents();
  await TestBed.inject(ApplicationInitStatus).donePromise;
  const fixture = TestBed.createComponent(TeacherApplicationDetailComponent);
  fixture.detectChanges();
  return { fixture, store };
}

describe('TeacherApplicationDetailComponent', () => {
  it('reads the row from the store cache (no single-item GET exists)', async () => {
    const { fixture, store } = await setup({});

    expect(store.find).toHaveBeenCalledWith('app-1');
    expect(fixture.componentInstance.item()).toMatchObject({ id: 'app-1' });
  });

  it("renders the applicant's displayName, not the raw userId, as visible text", async () => {
    const { fixture } = await setup({});

    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('User One');
    expect(text).not.toContain('user-1');
  });

  it("approve() calls decide() with the application's id and 'approved'", async () => {
    const decide = vi.fn(() =>
      of({ ...ROW, status: 'verified' } satisfies TeacherApplication),
    ) as unknown as TeacherApplicationsApiService['decide'];
    const { fixture } = await setup({ decide });

    fixture.componentInstance.approve(ROW);
    fixture.detectChanges();

    expect(decide).toHaveBeenCalledWith('app-1', { decision: 'approved' });
    expect(fixture.componentInstance.decided()).toBe('verified');
  });

  it('blocks reject() when the reason is shorter than 10 trimmed characters', async () => {
    const decide = vi.fn() as unknown as TeacherApplicationsApiService['decide'];
    const { fixture } = await setup({ decide });

    fixture.componentInstance.rejectForm.controls.reason.setValue('short');
    fixture.componentInstance.reject(ROW);

    expect(decide).not.toHaveBeenCalled();
    expect(fixture.componentInstance.rejectForm.invalid).toBe(true);
  });

  it('reject() calls decide() with the reason once the form is valid', async () => {
    const decide = vi.fn(() =>
      of({
        ...ROW,
        status: 'rejected',
        reason: 'credentials unverifiable',
      } satisfies TeacherApplication),
    ) as unknown as TeacherApplicationsApiService['decide'];
    const { fixture } = await setup({ decide });

    fixture.componentInstance.rejectForm.controls.reason.setValue('credentials unverifiable');
    fixture.componentInstance.reject(ROW);
    fixture.detectChanges();

    expect(decide).toHaveBeenCalledWith('app-1', {
      decision: 'rejected',
      reason: 'credentials unverifiable',
    });
    expect(fixture.componentInstance.decided()).toBe('rejected');
  });

  it('surfaces TEACHER_APPLICANT_NOT_ACTIVE translated on a decide error', async () => {
    const decide = vi.fn(() =>
      throwError(
        () =>
          new HttpErrorResponse({
            status: 409,
            error: { error: { code: 'TEACHER_APPLICANT_NOT_ACTIVE' } },
          }),
      ),
    ) as unknown as TeacherApplicationsApiService['decide'];
    const { fixture } = await setup({ decide });

    fixture.componentInstance.approve(ROW);
    fixture.detectChanges();

    expect(fixture.componentInstance.decisionErrorKey()).toBe(
      'errors.TEACHER_APPLICANT_NOT_ACTIVE',
    );
    expect(fixture.nativeElement.textContent as string).toContain(
      'Arizachining hisobi endi faol emas.',
    );
  });

  it('surfaces ACCOUNT_NOT_ACTIVE translated on a decide error', async () => {
    const decide = vi.fn(() =>
      throwError(
        () =>
          new HttpErrorResponse({
            status: 403,
            error: { error: { code: 'ACCOUNT_NOT_ACTIVE' } },
          }),
      ),
    ) as unknown as TeacherApplicationsApiService['decide'];
    const { fixture } = await setup({ decide });

    fixture.componentInstance.approve(ROW);
    fixture.detectChanges();

    expect(fixture.componentInstance.decisionErrorKey()).toBe('errors.ACCOUNT_NOT_ACTIVE');
  });

  describe('cold cache (direct link / refresh — no single-item GET exists)', () => {
    it('walks a second list page and finds the target there', async () => {
      const otherRow: TeacherApplication = { ...ROW, id: 'app-other', userId: 'other-user' };
      const getApplications = vi.fn((query: { cursor?: string }) => {
        if (!query.cursor) {
          return of({
            data: [otherRow],
            meta: { hasMore: true, nextCursor: 'cursor-2' },
          } satisfies TeacherApplicationsResponse);
        }
        if (query.cursor === 'cursor-2') {
          return of({
            data: [ROW],
            meta: { hasMore: false },
          } satisfies TeacherApplicationsResponse);
        }
        throw new Error(`unexpected cursor ${query.cursor}`);
      }) as unknown as TeacherApplicationsApiService['getApplications'];

      const { fixture } = await setup({ getApplications, find: () => undefined });

      await vi.waitFor(() => expect(fixture.componentInstance.item()).not.toBeNull());

      expect(getApplications).toHaveBeenCalledTimes(2);
      expect(fixture.componentInstance.item()).toMatchObject({ id: 'app-1' });
    });

    it('resolves subjects for a row found via the cold-cache walk, not just the store-cache hit', async () => {
      const rowWithSubjects: TeacherApplication = { ...ROW, subjectIds: ['cat-1'] };
      const getApplications = vi.fn(() =>
        of({
          data: [rowWithSubjects],
          meta: { hasMore: false },
        } satisfies TeacherApplicationsResponse),
      ) as unknown as TeacherApplicationsApiService['getApplications'];
      const resolveSubjects = vi.fn(() =>
        of([{ id: 'cat-1', name: 'Matematika' }] satisfies SubjectDisplayItem[]),
      ) as unknown as TeacherApplicationSubjectsService['resolveSubjects'];

      const { fixture } = await setup({
        getApplications,
        resolveSubjects,
        find: () => undefined,
      });

      await vi.waitFor(() => expect(fixture.componentInstance.item()).not.toBeNull());
      fixture.detectChanges();

      expect(resolveSubjects).toHaveBeenCalledWith(['cat-1']);
      expect(fixture.componentInstance.subjects()).toEqual([{ id: 'cat-1', name: 'Matematika' }]);
      expect(fixture.nativeElement.textContent as string).toContain('Matematika');
    });

    it('shows the "could not be found" message once the list is exhausted', async () => {
      const getApplications = vi.fn(() =>
        of({ data: [], meta: { hasMore: false } } satisfies TeacherApplicationsResponse),
      ) as unknown as TeacherApplicationsApiService['getApplications'];

      const { fixture } = await setup({ getApplications, find: () => undefined });

      await vi.waitFor(() => expect(fixture.componentInstance.itemLoading()).toBe(false));
      fixture.detectChanges();

      expect(fixture.componentInstance.item()).toBeNull();
    });
  });

  describe('subjects display (subjectIds resolved to category names)', () => {
    it('renders resolved category names, comma-separated', async () => {
      const rowWithSubjects: TeacherApplication = { ...ROW, subjectIds: ['cat-1', 'cat-2'] };
      const resolveSubjects = vi.fn(() =>
        of([
          { id: 'cat-1', name: 'Matematika' },
          { id: 'cat-2', name: 'Fizika' },
        ] satisfies SubjectDisplayItem[]),
      ) as unknown as TeacherApplicationSubjectsService['resolveSubjects'];
      const { fixture } = await setup({ resolveSubjects, find: () => rowWithSubjects });
      fixture.detectChanges();

      expect(resolveSubjects).toHaveBeenCalledWith(['cat-1', 'cat-2']);
      expect(fixture.componentInstance.subjects()).toEqual([
        { id: 'cat-1', name: 'Matematika' },
        { id: 'cat-2', name: 'Fizika' },
      ]);
      expect(fixture.nativeElement.textContent as string).toContain('Matematika, Fizika');
    });

    it('renders a distinct "unknown" label for a subjectId with no matching category', async () => {
      const rowWithSubjects: TeacherApplication = { ...ROW, subjectIds: ['deleted-cat'] };
      const resolveSubjects = vi.fn(() =>
        of([{ id: 'deleted-cat', name: null }] satisfies SubjectDisplayItem[]),
      ) as unknown as TeacherApplicationSubjectsService['resolveSubjects'];
      const { fixture } = await setup({ resolveSubjects, find: () => rowWithSubjects });
      // Pinned explicitly, not left to `readStoredLocale`'s default — that default reads
      // `localStorage`, which other spec files in this suite can leave populated.
      TestBed.inject(TranslocoService).setActiveLang('uz');
      fixture.detectChanges();

      expect(fixture.nativeElement.textContent as string).toContain("Noma'lum fan");
    });

    it('renders empty subjectIds sensibly (a dash, not blank, never a crash)', async () => {
      const resolveSubjects = vi.fn(() =>
        of([] satisfies SubjectDisplayItem[]),
      ) as unknown as TeacherApplicationSubjectsService['resolveSubjects'];
      const { fixture } = await setup({ resolveSubjects });
      fixture.detectChanges();

      expect(fixture.componentInstance.subjects()).toEqual([]);
      expect(fixture.nativeElement.textContent as string).toContain('—');
    });
  });
});
