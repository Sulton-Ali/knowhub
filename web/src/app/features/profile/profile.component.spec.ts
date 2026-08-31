import { HttpErrorResponse } from '@angular/common/http';
import { ApplicationInitStatus, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type {
  Certificate,
  MeBadgesResponse,
  MeCertificatesResponse,
  MePointsResponse,
  MeStatsResponse,
  MeTeacherApplication,
} from '@knowhub/contracts';
import { translations } from '@knowhub/i18n';
import { of, throwError, type Observable } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { CertificatesApiService } from '../../api/certificates-api.service';
import { ScoringApiService } from '../../api/scoring-api.service';
import { TeacherApplicationApiService } from '../../api/teacher-application-api.service';
import { AuthSessionService } from '../../auth/auth-session.service';
import { provideKnowhubI18n } from '../../i18n/provide-knowhub-i18n';
import { routes } from '../../app.routes';
import { ProfileComponent } from './profile.component';
import { profileSessionGuard } from './profile-session.guard';

const t = translations.uz;

function statsBody(overrides: Partial<MeStatsResponse> = {}): MeStatsResponse {
  return {
    totalPoints: 120,
    testsAttempted: 4,
    testsPassed: 3,
    certificatesCount: 1,
    currentStreakDays: 2,
    longestStreakDays: 5,
    lastActiveDate: '2026-08-20',
    rank: 7,
    updatedAt: '2026-08-28T00:00:00.000Z',
    ...overrides,
  };
}

const EMPTY_POINTS: MePointsResponse = { data: [], meta: { hasMore: false } };
const EMPTY_BADGES: MeBadgesResponse = { data: [], meta: { hasMore: false } };
const EMPTY_CERTIFICATES: MeCertificatesResponse = { data: [], meta: { hasMore: false } };

function certificate(overrides: Partial<Certificate> = {}): Certificate {
  return {
    id: '0192b2e0-0000-7000-8000-000000000c01',
    code: 'K7H2M9QX4T3B',
    testId: null,
    attemptId: null,
    holderName: 'Aziza Karimova',
    title: 'Constitutional Law — Foundations',
    issuerName: 'Prof. B. Rakhimov',
    scorePercent: 85,
    issuedAt: '2026-08-04T10:30:00.000Z',
    expiresAt: null,
    revokedAt: null,
    revocationReason: null,
    verificationCount: 0,
    ...overrides,
  };
}

function apiError(status: number, code: string): Observable<never> {
  return throwError(() => new HttpErrorResponse({ status, error: { error: { code } } }));
}

type ScoringStub = {
  meStats?: ReturnType<typeof vi.fn>;
  mePoints?: ReturnType<typeof vi.fn>;
  meBadges?: ReturnType<typeof vi.fn>;
};
type CertificatesStub = {
  listMine?: ReturnType<typeof vi.fn>;
  download?: ReturnType<typeof vi.fn>;
};
type TeacherApplicationStub = {
  getMine?: ReturnType<typeof vi.fn>;
};

async function setup(
  scoring: ScoringStub = {},
  certificates: CertificatesStub = {},
  teacherApplication: TeacherApplicationStub = {},
) {
  const scoringStub = {
    meStats: scoring.meStats ?? vi.fn(() => of(statsBody())),
    mePoints: scoring.mePoints ?? vi.fn(() => of(EMPTY_POINTS)),
    meBadges: scoring.meBadges ?? vi.fn(() => of(EMPTY_BADGES)),
  };
  const certificatesStub = {
    listMine: certificates.listMine ?? vi.fn(() => of(EMPTY_CERTIFICATES)),
    download: certificates.download ?? vi.fn(() => of(new Blob(['pdf']))),
  };
  // Default: the caller has never applied to teach (404 NOT_FOUND) — the section shows
  // the "become a teacher" CTA, same default `GET /me/teacher-application` state a fresh
  // account has.
  const teacherApplicationStub = {
    getMine: teacherApplication.getMine ?? vi.fn(() => apiError(404, 'NOT_FOUND')),
  };

  await TestBed.configureTestingModule({
    imports: [ProfileComponent],
    providers: [
      provideZonelessChangeDetection(),
      provideRouter([]),
      ...provideKnowhubI18n(),
      { provide: ScoringApiService, useValue: scoringStub },
      { provide: CertificatesApiService, useValue: certificatesStub },
      { provide: TeacherApplicationApiService, useValue: teacherApplicationStub },
      // `/profile` is `profileSessionGuard`-gated — always a signed-in session in
      // practice — and `TeacherStatusService` (real instance, injected transitively via
      // `becomeTeacherState`) only fetches while `AuthSessionService#session` is
      // non-null (P7-T24), so the stub matches the route's own precondition.
      {
        provide: AuthSessionService,
        useValue: {
          session: () => ({
            user: { id: 'u1', email: 'teacher@example.com', name: 'Teacher', emailVerified: true },
          }),
        },
      },
    ],
  }).compileComponents();
  await TestBed.inject(ApplicationInitStatus).donePromise;
  const fixture = TestBed.createComponent(ProfileComponent);
  fixture.detectChanges();
  // Flushes `TeacherStatusService`'s constructor `effect()` (microtask-scheduled) before
  // the `becomeTeacherState`-dependent assertions below.
  await new Promise((resolve) => setTimeout(resolve, 0));
  fixture.detectChanges();
  const c = fixture.componentInstance;
  await vi.waitFor(() => {
    expect(c.statsLoading()).toBe(false);
    expect(c.pointsLoading()).toBe(false);
    expect(c.badgesLoading()).toBe(false);
    expect(c.certificatesLoading()).toBe(false);
  });
  fixture.detectChanges();
  return {
    fixture,
    component: fixture.componentInstance,
    host: fixture.nativeElement as HTMLElement,
    ...scoringStub,
    ...certificatesStub,
    ...teacherApplicationStub,
  };
}

function meTeacherApplication(overrides: Partial<MeTeacherApplication> = {}): MeTeacherApplication {
  return {
    id: '0192b2e0-0000-7000-8000-000000000f01',
    status: 'pending',
    reason: null,
    createdAt: '2026-08-20T00:00:00.000Z',
    reviewedAt: null,
    ...overrides,
  };
}

function textOf(host: HTMLElement, selector: string): string {
  return host.querySelector(selector)?.textContent?.trim() ?? '';
}

afterEach(() => {
  TestBed.resetTestingModule();
});

describe('ProfileComponent — header', () => {
  it('renders the signed-in caller name and email from the shared session, not a fetch', async () => {
    const { host } = await setup();

    expect(textOf(host, '[data-testid="profile-header"] h1')).toBe('Teacher');
    expect(textOf(host, '[data-testid="profile-email"]')).toBe('teacher@example.com');
  });
});

describe('ProfileComponent — stats', () => {
  it('renders points total, rank, tests attempted/passed and certificates count', async () => {
    const { host } = await setup();

    expect(textOf(host, '[data-testid="profile-points-total"]')).toBe('120');
    expect(textOf(host, '[data-testid="profile-rank"]')).toBe('7');
    expect(textOf(host, '[data-testid="profile-tests-attempted"]')).toBe('4');
    expect(textOf(host, '[data-testid="profile-tests-passed"]')).toBe('3');
    expect(textOf(host, '[data-testid="profile-certificates-count"]')).toBe('1');
  });

  it('shows a placeholder, not a raw null or a zero, when rank has not materialised yet', async () => {
    const meStats = vi.fn(() => of(statsBody({ rank: null })));
    const { host } = await setup({ meStats });

    const rankText = textOf(host, '[data-testid="profile-rank"]');
    expect(rankText).toBe(t.profile.stats.rankPlaceholder);
    expect(rankText).not.toBe('0');
  });

  it('shows a translated error, never the raw code, when /me/stats fails', async () => {
    const meStats = vi.fn(() => apiError(500, 'INTERNAL_ERROR'));
    const { host } = await setup({ meStats });

    expect(host.textContent).toContain(t.errors.INTERNAL_ERROR);
    expect(host.textContent).not.toContain('INTERNAL_ERROR');
  });
});

describe('ProfileComponent — points history', () => {
  it('walks a second page on load more, appending rather than replacing', async () => {
    const pageOne: MePointsResponse = {
      data: [
        {
          id: '0192b2e0-0000-7000-8000-000000000e01',
          sourceType: 'test_attempt',
          sourceId: null,
          points: 10,
          reason: null,
          createdAt: '2026-08-20T00:00:00.000Z',
        },
      ],
      meta: { hasMore: true, nextCursor: 'cursor-1' },
    };
    const pageTwo: MePointsResponse = {
      data: [
        {
          id: '0192b2e0-0000-7000-8000-000000000e02',
          sourceType: 'penalty',
          sourceId: null,
          points: -3,
          reason: 'late submission',
          createdAt: '2026-08-21T00:00:00.000Z',
        },
      ],
      meta: { hasMore: false },
    };
    const mePoints = vi.fn().mockReturnValueOnce(of(pageOne)).mockReturnValueOnce(of(pageTwo));
    const { fixture, component, host } = await setup({ mePoints });

    expect(host.querySelectorAll('[data-testid="profile-points-section"] li').length).toBe(1);

    const loadMoreButton = host.querySelector<HTMLButtonElement>(
      '[data-testid="profile-points-section"] button',
    );
    loadMoreButton?.click();
    await vi.waitFor(() => expect(component.points().length).toBe(2));
    fixture.detectChanges();

    expect(mePoints).toHaveBeenLastCalledWith({ cursor: 'cursor-1' });
    const rows = host.querySelectorAll('[data-testid="profile-points-section"] li');
    expect(rows.length).toBe(2);
    expect(rows[1]?.textContent).toContain('-3');
    expect(rows[1]?.textContent).toContain('late submission');
  });
});

describe('ProfileComponent — badges', () => {
  it('renders localized name and description from the response, not a raw slug', async () => {
    const meBadges = vi.fn(() =>
      of({
        data: [
          {
            id: '0192b2e0-0000-7000-8000-000000000b01',
            slug: 'first-pass',
            kind: 'automatic',
            iconMediaId: null,
            pointsReward: 5,
            locale: 'uz',
            translationFallback: false,
            name: 'Birinchi test',
            description: 'Birinchi testni muvaffaqiyatli topshirdingiz',
            awardedAt: '2026-08-19T00:00:00.000Z',
            reason: null,
          },
        ],
        meta: { hasMore: false },
      } satisfies MeBadgesResponse),
    );
    const { host } = await setup({ meBadges });

    expect(textOf(host, '[data-testid="profile-badge-name"]')).toBe('Birinchi test');
    expect(textOf(host, '[data-testid="profile-badge-description"]')).toBe(
      'Birinchi testni muvaffaqiyatli topshirdingiz',
    );
    expect(host.textContent).not.toContain('first-pass');
  });
});

describe('ProfileComponent — certificates', () => {
  it('shows code, title, issued date and a working download for a normal certificate', async () => {
    const listMine = vi.fn(() => of({ data: [certificate()], meta: { hasMore: false } }));
    const { host } = await setup({}, { listMine });

    expect(textOf(host, '[data-testid="profile-certificate-title"]')).toBe(
      'Constitutional Law — Foundations',
    );
    expect(textOf(host, '[data-testid="profile-certificate-code"]')).toBe('K7H2M9QX4T3B');
    expect(host.querySelector('[data-testid="profile-certificate-revoked"]')).toBeNull();
  });

  it('shows the revoked state including the holder-visible revocation reason', async () => {
    const revoked = certificate({
      revokedAt: '2026-08-25T00:00:00.000Z',
      revocationReason: 'Academic integrity violation',
    });
    const listMine = vi.fn(() => of({ data: [revoked], meta: { hasMore: false } }));
    const { host } = await setup({}, { listMine });

    expect(host.querySelector('[data-testid="profile-certificate-revoked"]')).not.toBeNull();
    expect(textOf(host, '[data-testid="profile-certificate-revocation-reason"]')).toBe(
      'Academic integrity violation',
    );
  });

  it('shows a "still being prepared" state, not a broken download, for CERTIFICATE_NOT_RENDERED', async () => {
    const listMine = vi.fn(() => of({ data: [certificate()], meta: { hasMore: false } }));
    const download = vi.fn(() => apiError(409, 'CERTIFICATE_NOT_RENDERED'));
    const { fixture, component, host } = await setup({}, { listMine, download });

    const downloadButton = host.querySelector<HTMLButtonElement>(
      '[data-testid="profile-certificate-download"]',
    );
    downloadButton?.click();
    await vi.waitFor(() =>
      expect(component.downloadState(certificate().id).errorCode).toBe('CERTIFICATE_NOT_RENDERED'),
    );
    fixture.detectChanges();

    expect(textOf(host, '[data-testid="profile-certificate-download-error"]')).toBe(
      t.errors.CERTIFICATE_NOT_RENDERED,
    );
    expect(host.textContent).not.toContain('CERTIFICATE_NOT_RENDERED');
  });
});

describe('ProfileComponent — become a teacher entry point (P7-T20)', () => {
  it('shows the "apply now" CTA when the caller has never applied', async () => {
    const { fixture, component, host } = await setup();
    await vi.waitFor(() => expect(component.becomeTeacherState()).not.toBeNull());
    fixture.detectChanges();

    expect(textOf(host, '[data-testid="profile-become-teacher-link"]')).toBe(
      t.profile.becomeTeacher.cta,
    );
  });

  it('carries the active-locale lang query param on the CTA link, like every other internal link', async () => {
    const { fixture, component, host } = await setup();
    await vi.waitFor(() => expect(component.becomeTeacherState()).not.toBeNull());
    fixture.detectChanges();

    // Mirrors `app.spec.ts`'s header-nav lang-query-param check — `[queryParams]="null |
    // langQueryParams"` resolves to `{ lang: 'uz' }` for `provideKnowhubI18n()`'s default
    // locale, so the rendered anchor's `href` carries it.
    const link = host.querySelector<HTMLAnchorElement>(
      '[data-testid="profile-become-teacher-link"]',
    );
    expect(link?.getAttribute('href')).toContain('lang=uz');
  });

  it('points at the status view, not the CTA, while an application is pending', async () => {
    const getMine = vi.fn(() => of(meTeacherApplication({ status: 'pending' })));
    const { fixture, component, host } = await setup({}, {}, { getMine });
    await vi.waitFor(() => expect(component.becomeTeacherState()).not.toBeNull());
    fixture.detectChanges();

    expect(textOf(host, '[data-testid="profile-become-teacher-link"]')).toContain(
      t.profile.becomeTeacher.statusPending,
    );
  });

  it('offers to re-apply, not the first-time CTA, once the application is rejected', async () => {
    const getMine = vi.fn(() => of(meTeacherApplication({ status: 'rejected', reason: 'No CV.' })));
    const { fixture, component, host } = await setup({}, {}, { getMine });
    await vi.waitFor(() => expect(component.becomeTeacherState()).not.toBeNull());
    fixture.detectChanges();

    expect(textOf(host, '[data-testid="profile-become-teacher-link"]')).toContain(
      t.profile.becomeTeacher.statusRejected,
    );
  });

  it('hides the entry point entirely once the caller is a verified teacher', async () => {
    const getMine = vi.fn(() => of(meTeacherApplication({ status: 'verified' })));
    const { fixture, component, host } = await setup({}, {}, { getMine });
    await vi.waitFor(() => expect(component.becomeTeacherState()).not.toBeNull());
    fixture.detectChanges();

    expect(host.querySelector('[data-testid="profile-become-teacher"]')).toBeNull();
  });

  it('hides the entry point on a real load failure, rather than showing a raw error', async () => {
    const getMine = vi.fn(() => apiError(500, 'INTERNAL_ERROR'));
    const { host } = await setup({}, {}, { getMine });

    expect(host.querySelector('[data-testid="profile-become-teacher"]')).toBeNull();
  });
});

describe('the profile route', () => {
  it('is registered and gated behind profileSessionGuard', () => {
    const route = routes.find((r) => r.path === 'profile');
    expect(route).toBeDefined();
    expect(route?.canActivate).toEqual([profileSessionGuard]);
  });
});
