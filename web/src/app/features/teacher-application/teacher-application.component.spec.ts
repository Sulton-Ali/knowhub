import { HttpErrorResponse } from '@angular/common/http';
import { ApplicationInitStatus, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type {
  ApplyTeacherRequest,
  CategoriesResponse,
  CategoryTreeNode,
  MeTeacherApplication,
  TeacherApplication,
} from '@knowhub/contracts';
import { translations } from '@knowhub/i18n';
import { of, throwError, type Observable } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { TaxonomyApiService } from '../../api/taxonomy-api.service';
import { TeacherApplicationApiService } from '../../api/teacher-application-api.service';
import { provideKnowhubI18n } from '../../i18n/provide-knowhub-i18n';
import { routes } from '../../app.routes';
import { TeacherApplicationComponent } from './teacher-application.component';
import { teacherApplicationSessionGuard } from './teacher-application-session.guard';

const t = translations.uz;

function category(overrides: Partial<CategoryTreeNode> = {}): CategoryTreeNode {
  return {
    id: '0192b2e0-0000-7000-8000-000000000c01',
    slug: 'math',
    depth: 0,
    sortOrder: 0,
    icon: null,
    isActive: true,
    name: 'Matematika',
    description: null,
    children: [],
    ...overrides,
  };
}

const MATH = category({ id: '0192b2e0-0000-7000-8000-000000000c01', name: 'Matematika' });
const PHYSICS = category({
  id: '0192b2e0-0000-7000-8000-000000000c02',
  slug: 'physics',
  name: 'Fizika',
});

function categoriesPage(nodes: CategoryTreeNode[] = [MATH, PHYSICS]): CategoriesResponse {
  return { data: nodes, meta: { hasMore: false } };
}

function meApplication(overrides: Partial<MeTeacherApplication> = {}): MeTeacherApplication {
  return {
    id: '0192b2e0-0000-7000-8000-000000000f01',
    status: 'pending',
    reason: null,
    createdAt: '2026-08-20T00:00:00.000Z',
    reviewedAt: null,
    ...overrides,
  };
}

function createdApplication(overrides: Partial<TeacherApplication> = {}): TeacherApplication {
  return {
    id: '0192b2e0-0000-7000-8000-000000000f02',
    userId: 'user-1',
    applicant: { id: 'user-1', displayName: 'User One' },
    motivation: 'I love teaching.',
    credentials: 'PhD in Mathematics.',
    subjectIds: [MATH.id],
    status: 'pending',
    reviewedBy: null,
    reviewedAt: null,
    reason: null,
    createdAt: '2026-08-30T00:00:00.000Z',
    ...overrides,
  };
}

function apiError(status: number, code: string): Observable<never> {
  return throwError(() => new HttpErrorResponse({ status, error: { error: { code } } }));
}

type ApiStub = {
  getMine?: ReturnType<typeof vi.fn>;
  apply?: ReturnType<typeof vi.fn>;
};
type TaxonomyStub = {
  listCategories?: ReturnType<typeof vi.fn>;
};

async function setup(api: ApiStub = {}, taxonomy: TaxonomyStub = {}) {
  const apiStub = {
    getMine: api.getMine ?? vi.fn(() => apiError(404, 'NOT_FOUND')),
    apply: api.apply ?? vi.fn(() => of(createdApplication())),
  };
  const taxonomyStub = {
    listCategories: taxonomy.listCategories ?? vi.fn(() => of(categoriesPage())),
  };

  await TestBed.configureTestingModule({
    imports: [TeacherApplicationComponent],
    providers: [
      provideZonelessChangeDetection(),
      provideRouter([]),
      ...provideKnowhubI18n(),
      { provide: TeacherApplicationApiService, useValue: apiStub },
      { provide: TaxonomyApiService, useValue: taxonomyStub },
    ],
  }).compileComponents();
  await TestBed.inject(ApplicationInitStatus).donePromise;
  const fixture = TestBed.createComponent(TeacherApplicationComponent);
  fixture.detectChanges();
  const c = fixture.componentInstance;
  await vi.waitFor(() => {
    expect(c.loading()).toBe(false);
    expect(c.categoriesLoading()).toBe(false);
  });
  fixture.detectChanges();
  return {
    fixture,
    component: c,
    host: fixture.nativeElement as HTMLElement,
    ...apiStub,
    ...taxonomyStub,
  };
}

function textOf(host: HTMLElement, selector: string): string {
  return host.querySelector(selector)?.textContent?.trim() ?? '';
}

afterEach(() => {
  TestBed.resetTestingModule();
});

describe('TeacherApplicationComponent — apply form validation', () => {
  it('blocks submit and makes no HTTP call while the form is empty', async () => {
    const apply = vi.fn(() => of(createdApplication()));
    const { fixture, component, host } = await setup({ apply });

    const submitButton = host.querySelector<HTMLButtonElement>(
      '[data-testid="teacher-application-submit"]',
    );
    expect(submitButton?.disabled).toBe(true);

    await component.submit();
    fixture.detectChanges();

    expect(apply).not.toHaveBeenCalled();
  });

  it('stays blocked with motivation and credentials filled but no subject selected', async () => {
    const apply = vi.fn(() => of(createdApplication()));
    const { component } = await setup({ apply });

    component.form.setValue({ motivation: 'Why', credentials: 'Creds' });
    expect(component.canSubmit()).toBe(false);

    await component.submit();
    expect(apply).not.toHaveBeenCalled();
  });

  it('posts the exact payload once motivation, credentials and a subject are all set', async () => {
    const apply = vi.fn(() => of(createdApplication()));
    const { fixture, component, host } = await setup({ apply });

    component.form.setValue({
      motivation: 'I love teaching.',
      credentials: 'PhD in Mathematics.',
    });
    const mathCheckbox = host.querySelector<HTMLInputElement>(
      `[data-testid="teacher-application-subject-${MATH.id}"]`,
    );
    mathCheckbox?.click();
    fixture.detectChanges();
    expect(component.canSubmit()).toBe(true);

    await component.submit();

    const expected: ApplyTeacherRequest = {
      motivation: 'I love teaching.',
      credentials: 'PhD in Mathematics.',
      subjectIds: [MATH.id],
    };
    expect(apply).toHaveBeenCalledExactlyOnceWith(expected);
  });
});

describe('TeacherApplicationComponent — submit error codes', () => {
  const cases: Array<{ code: string; status: number }> = [
    { code: 'TEACHER_APPLICATION_ALREADY_PENDING', status: 409 },
    { code: 'TEACHER_ALREADY_VERIFIED', status: 409 },
    { code: 'ACCOUNT_NOT_ACTIVE', status: 403 },
  ];

  for (const { code, status } of cases) {
    it(`renders the translated message for ${code}, never the raw code`, async () => {
      const apply = vi.fn(() => apiError(status, code));
      const { fixture, component, host } = await setup({ apply });

      component.form.setValue({ motivation: 'Why', credentials: 'Creds' });
      component.toggleSubject(MATH.id);
      fixture.detectChanges();

      await component.submit();
      fixture.detectChanges();

      const errorText = textOf(host, '[data-testid="teacher-application-submit-error"]');
      expect(errorText).toBe((t.errors as Record<string, string>)[code]);
      expect(host.textContent).not.toContain(code);
    });
  }
});

describe('TeacherApplicationComponent — status view', () => {
  it('shows the pending state without a form to resubmit', async () => {
    const getMine = vi.fn(() => of(meApplication({ status: 'pending' })));
    const { host } = await setup({ getMine });

    expect(host.querySelector('[data-testid="teacher-application-status-pending"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="teacher-application-form"]')).toBeNull();
  });

  it('shows the rejection reason and offers the form again to re-apply', async () => {
    const getMine = vi.fn(() =>
      of(
        meApplication({
          status: 'rejected',
          reason: 'Credentials could not be verified.',
          reviewedAt: '2026-08-25T00:00:00.000Z',
        }),
      ),
    );
    const { host } = await setup({ getMine });

    expect(textOf(host, '[data-testid="teacher-application-rejection-reason"]')).toBe(
      'Credentials could not be verified.',
    );
    expect(host.querySelector('[data-testid="teacher-application-form"]')).not.toBeNull();
  });

  it('shows the verified state and hides the form entirely', async () => {
    const getMine = vi.fn(() => of(meApplication({ status: 'verified' })));
    const { host } = await setup({ getMine });

    expect(
      host.querySelector('[data-testid="teacher-application-status-verified"]'),
    ).not.toBeNull();
    expect(host.querySelector('[data-testid="teacher-application-form"]')).toBeNull();
  });

  it('shows the form with no status banner when the caller has never applied (404)', async () => {
    const getMine = vi.fn(() => apiError(404, 'NOT_FOUND'));
    const { host } = await setup({ getMine });

    expect(host.querySelector('[data-testid="teacher-application-form"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="teacher-application-status-pending"]')).toBeNull();
    expect(host.querySelector('[data-testid="teacher-application-rejection-banner"]')).toBeNull();
  });

  it('surfaces a real load failure distinctly from the never-applied 404 case', async () => {
    const getMine = vi.fn(() => apiError(500, 'INTERNAL_ERROR'));
    const { host } = await setup({ getMine });

    expect(textOf(host, '[data-testid="teacher-application-load-error"]')).toBe(
      t.errors.INTERNAL_ERROR,
    );
    expect(host.querySelector('[data-testid="teacher-application-form"]')).toBeNull();
  });
});

describe('TeacherApplicationComponent — re-apply after rejection', () => {
  it('submits a fresh application and switches the view to the new pending status', async () => {
    const getMine = vi.fn(() => of(meApplication({ status: 'rejected', reason: 'Try again.' })));
    const apply = vi.fn(() => of(createdApplication({ status: 'pending' })));
    const { fixture, component, host } = await setup({ getMine, apply });

    component.form.setValue({ motivation: 'Second try.', credentials: 'New credentials.' });
    component.toggleSubject(MATH.id);
    fixture.detectChanges();

    await component.submit();
    fixture.detectChanges();

    expect(apply).toHaveBeenCalledExactlyOnceWith({
      motivation: 'Second try.',
      credentials: 'New credentials.',
      subjectIds: [MATH.id],
    });
    expect(component.application()?.status).toBe('pending');
    expect(host.querySelector('[data-testid="teacher-application-status-pending"]')).not.toBeNull();
    expect(textOf(host, '[data-testid="teacher-application-success"]')).toBe(
      t.teacherApplication.success,
    );
  });
});

describe('the apply-to-teach route', () => {
  it('is registered and gated behind teacherApplicationSessionGuard', () => {
    const route = routes.find((r) => r.path === 'apply-to-teach');
    expect(route).toBeDefined();
    expect(route?.canActivate).toEqual([teacherApplicationSessionGuard]);
  });
});
