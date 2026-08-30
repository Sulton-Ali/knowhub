import { HttpErrorResponse } from '@angular/common/http';
import { ApplicationInitStatus, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { CreateReportRequest, Report } from '@knowhub/contracts';
import { translations } from '@knowhub/i18n';
import { of, throwError, type Observable } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { AuthSessionService } from '../../auth/auth-session.service';
import { provideKnowhubI18n } from '../../i18n/provide-knowhub-i18n';
import { ReportsApiService } from '../../api/reports-api.service';
import { ReportButtonComponent } from './report-button.component';

const t = translations.uz;

const TARGET_ID = '0192b2e0-0000-7000-8000-000000000001';

const SIGNED_IN = {
  user: { id: 'u1', email: 'reader@example.com', name: 'Reader', emailVerified: true },
};

function createdReport(overrides: Partial<Report> = {}): Report {
  return {
    id: '0192b2e0-0000-7000-8000-000000000f10',
    reporterId: 'u1',
    targetType: 'content',
    targetId: TARGET_ID,
    reason: 'Spam',
    details: null,
    status: 'open',
    resolvedBy: null,
    resolvedAt: null,
    createdAt: '2026-08-30T00:00:00.000Z',
    ...overrides,
  };
}

function apiError(status: number, code: string): Observable<never> {
  return throwError(() => new HttpErrorResponse({ status, error: { error: { code } } }));
}

async function setup(options: {
  signedIn: boolean;
  file?: ReturnType<typeof vi.fn>;
  targetType?: 'content' | 'library_item' | 'test' | 'path';
}) {
  const fileStub = options.file ?? vi.fn(() => of(createdReport()));

  await TestBed.configureTestingModule({
    imports: [ReportButtonComponent],
    providers: [
      provideZonelessChangeDetection(),
      ...provideKnowhubI18n(),
      {
        provide: AuthSessionService,
        useValue: { session: () => (options.signedIn ? SIGNED_IN : null) },
      },
      { provide: ReportsApiService, useValue: { file: fileStub } },
    ],
  }).compileComponents();
  await TestBed.inject(ApplicationInitStatus).donePromise;

  const fixture = TestBed.createComponent(ReportButtonComponent);
  fixture.componentRef.setInput('targetType', options.targetType ?? 'content');
  fixture.componentRef.setInput('targetId', TARGET_ID);
  fixture.detectChanges();

  return {
    fixture,
    component: fixture.componentInstance,
    host: fixture.nativeElement as HTMLElement,
    file: fileStub,
  };
}

function textOf(host: HTMLElement, selector: string): string {
  return host.querySelector(selector)?.textContent?.trim() ?? '';
}

afterEach(() => {
  TestBed.resetTestingModule();
});

describe('ReportButtonComponent — visibility', () => {
  it('renders nothing when signed out', async () => {
    const { host } = await setup({ signedIn: false });

    expect(host.querySelector('[data-testid="report-button-trigger"]')).toBeNull();
    expect(host.textContent?.trim()).toBe('');
  });

  it('shows the trigger button when signed in', async () => {
    const { host } = await setup({ signedIn: true });

    expect(host.querySelector('[data-testid="report-button-trigger"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="report-button-form"]')).toBeNull();
  });

  it('expands the form on click, with no HTTP call yet', async () => {
    const file = vi.fn(() => of(createdReport()));
    const { fixture, host, file: fileStub } = await setup({ signedIn: true, file });

    host.querySelector<HTMLButtonElement>('[data-testid="report-button-trigger"]')?.click();
    fixture.detectChanges();

    expect(host.querySelector('[data-testid="report-button-form"]')).not.toBeNull();
    expect(fileStub).not.toHaveBeenCalled();
  });
});

describe('ReportButtonComponent — submission', () => {
  it('blocks submit and makes no HTTP call while reason is empty', async () => {
    const file = vi.fn(() => of(createdReport()));
    const { fixture, host, component, file: fileStub } = await setup({ signedIn: true, file });

    host.querySelector<HTMLButtonElement>('[data-testid="report-button-trigger"]')?.click();
    fixture.detectChanges();

    const submitButton = host.querySelector<HTMLButtonElement>(
      '[data-testid="report-button-submit"]',
    );
    expect(submitButton?.disabled).toBe(true);

    await component.submit();
    expect(fileStub).not.toHaveBeenCalled();
  });

  it('blocks submit while reason is whitespace only', async () => {
    const { fixture, component, file } = await setup({ signedIn: true });

    component.expand();
    fixture.detectChanges();
    component.form.controls.reason.setValue('   ');

    expect(component.canSubmit()).toBe(false);
    await component.submit();
    expect(file).not.toHaveBeenCalled();
  });

  it('posts the exact payload with reason trimmed and no details key when blank', async () => {
    const file = vi.fn(() => of(createdReport()));
    const { fixture, component } = await setup({
      signedIn: true,
      file,
      targetType: 'library_item',
    });

    component.expand();
    fixture.detectChanges();
    component.form.setValue({ reason: '  Spam  ', details: '   ' });
    fixture.detectChanges();
    expect(component.canSubmit()).toBe(true);

    await component.submit();

    const expected: CreateReportRequest = {
      targetType: 'library_item',
      targetId: TARGET_ID,
      reason: 'Spam',
    };
    expect(file).toHaveBeenCalledExactlyOnceWith(expected);
  });

  it('includes trimmed details when present', async () => {
    const file = vi.fn(() => of(createdReport()));
    const { fixture, component } = await setup({ signedIn: true, file });

    component.expand();
    fixture.detectChanges();
    component.form.setValue({ reason: 'Broken link', details: '  404s.  ' });

    await component.submit();

    expect(file).toHaveBeenCalledExactlyOnceWith({
      targetType: 'content',
      targetId: TARGET_ID,
      reason: 'Broken link',
      details: '404s.',
    });
  });

  it('shows a success confirmation and hides the form after a successful submit', async () => {
    const file = vi.fn(() => of(createdReport()));
    const { fixture, host, component } = await setup({ signedIn: true, file });

    component.expand();
    fixture.detectChanges();
    component.form.setValue({ reason: 'Spam', details: '' });

    await component.submit();
    fixture.detectChanges();

    expect(textOf(host, '[data-testid="report-button-success"]')).toBe(t.reportForm.success);
    expect(host.querySelector('[data-testid="report-button-form"]')).toBeNull();
    expect(host.querySelector('[data-testid="report-button-trigger"]')).toBeNull();
  });

  it('cancel clears the form and collapses it without an HTTP call', async () => {
    const file = vi.fn(() => of(createdReport()));
    const { fixture, host, component } = await setup({ signedIn: true, file });

    component.expand();
    fixture.detectChanges();
    component.form.setValue({ reason: 'Spam', details: '' });

    host.querySelector<HTMLButtonElement>('[data-testid="report-button-cancel"]')?.click();
    fixture.detectChanges();

    expect(file).not.toHaveBeenCalled();
    expect(host.querySelector('[data-testid="report-button-trigger"]')).not.toBeNull();
    expect(component.form.controls.reason.value).toBe('');
  });
});

describe('ReportButtonComponent — server error codes', () => {
  const cases: Array<{ code: string; status: number }> = [
    { code: 'UNAUTHENTICATED', status: 401 },
    { code: 'VALIDATION_FAILED', status: 400 },
  ];

  for (const { code, status } of cases) {
    it(`renders the translated message for ${code}, never the raw code, and keeps the form open`, async () => {
      const file = vi.fn(() => apiError(status, code));
      const { fixture, host, component } = await setup({ signedIn: true, file });

      component.expand();
      fixture.detectChanges();
      component.form.setValue({ reason: 'Spam', details: '' });

      await component.submit();
      fixture.detectChanges();

      const errorText = textOf(host, '[data-testid="report-button-error"]');
      expect(errorText).toBe((t.errors as Record<string, string>)[code]);
      expect(host.textContent).not.toContain(code);
      expect(host.querySelector('[data-testid="report-button-form"]')).not.toBeNull();
    });
  }
});
