import { DatePipe, DecimalPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import type {
  Certificate,
  MeStatsResponse,
  PointEvent,
  TeacherApplicationStatus,
  UserBadge,
} from '@knowhub/contracts';
import { type I18nLocale } from '@knowhub/i18n';
import { firstValueFrom } from 'rxjs';

import { CertificatesApiService } from '../../api/certificates-api.service';
import { knowhubApiErrorCode, knowhubApiErrorCodeAsync } from '../../api/knowhub-api-error';
import { ScoringApiService } from '../../api/scoring-api.service';
import { TeacherApplicationApiService } from '../../api/teacher-application-api.service';

type DownloadState = { pending: boolean; errorCode: string | null };
const IDLE_DOWNLOAD: DownloadState = { pending: false, errorCode: null };

/** `becomeTeacher` entry-point state: `'none'` means the caller has never applied. */
type BecomeTeacherState = 'none' | TeacherApplicationStatus;

/**
 * `/profile` (`docs/05-API.md` § Scoring and gamification, § Certificates) — the caller's
 * own points, rank, badges and certificates. Authenticated, `profileSessionGuard`-gated,
 * client-rendered like every other authed, per-user destination (`author/**`) — this is
 * `req.knowHubUserId`-scoped state, never a shell worth prerendering or SSR-ing.
 *
 * Each section (stats, points, badges, certificates) loads independently and fails
 * independently: a `/me/badges` outage does not blank the stats header, and vice versa.
 * The `becomeTeacher` section (P7-T20) follows the same posture, but fails SILENTLY — a
 * `/me/teacher-application` outage here just hides the entry point rather than adding a
 * banner, since it is a minor nav affordance, not one of this page's own data sections.
 */
@Component({
  selector: 'app-profile',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, DatePipe, DecimalPipe, RouterLink],
  template: `
    <header class="mb-8">
      <h1 class="text-3xl font-semibold tracking-tight">{{ 'profile.title' | transloco }}</h1>
    </header>

    @if (becomeTeacherState(); as state) {
      @if (state !== 'verified') {
        <section class="mb-10" data-testid="profile-become-teacher">
          <div class="rounded-xl border border-slate-200 bg-white p-4">
            <h2 class="text-lg font-semibold text-slate-900">
              {{ 'profile.becomeTeacher.heading' | transloco }}
            </h2>
            <p class="mt-1 text-sm text-slate-600">
              {{ 'profile.becomeTeacher.description' | transloco }}
            </p>
            <a
              routerLink="/apply-to-teach"
              class="mt-3 inline-block text-sm font-medium text-slate-900 hover:underline"
              data-testid="profile-become-teacher-link"
            >
              @if (state === 'pending') {
                {{ 'profile.becomeTeacher.statusPending' | transloco }}
                {{ 'profile.becomeTeacher.viewLink' | transloco }}
              } @else if (state === 'rejected') {
                {{ 'profile.becomeTeacher.statusRejected' | transloco }}
                {{ 'profile.becomeTeacher.viewLink' | transloco }}
              } @else {
                {{ 'profile.becomeTeacher.cta' | transloco }}
              }
            </a>
          </div>
        </section>
      }
    }

    <section class="mb-10" data-testid="profile-stats">
      @if (statsLoading()) {
        <p class="text-slate-600">{{ 'content.loading' | transloco }}</p>
      } @else if (statsErrorCode()) {
        <p class="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900">
          {{ 'errors.' + statsErrorCode() | transloco }}
        </p>
      } @else if (stats(); as s) {
        <dl class="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div class="rounded-xl border border-slate-200 bg-white p-4">
            <dt class="text-xs font-medium uppercase tracking-wide text-slate-500">
              {{ 'profile.stats.pointsLabel' | transloco }}
            </dt>
            <dd class="text-2xl font-semibold text-slate-900" data-testid="profile-points-total">
              {{ s.totalPoints | number }}
            </dd>
          </div>
          <div class="rounded-xl border border-slate-200 bg-white p-4">
            <dt class="text-xs font-medium uppercase tracking-wide text-slate-500">
              {{ 'profile.stats.rankLabel' | transloco }}
            </dt>
            <dd class="text-2xl font-semibold text-slate-900" data-testid="profile-rank">
              @if (s.rank !== null) {
                {{ s.rank | number }}
              } @else {
                <span class="text-base font-normal text-slate-500">{{
                  'profile.stats.rankPlaceholder' | transloco
                }}</span>
              }
            </dd>
          </div>
          <div class="rounded-xl border border-slate-200 bg-white p-4">
            <dt class="text-xs font-medium uppercase tracking-wide text-slate-500">
              {{ 'profile.stats.testsAttemptedLabel' | transloco }}
            </dt>
            <dd class="text-2xl font-semibold text-slate-900" data-testid="profile-tests-attempted">
              {{ s.testsAttempted | number }}
            </dd>
          </div>
          <div class="rounded-xl border border-slate-200 bg-white p-4">
            <dt class="text-xs font-medium uppercase tracking-wide text-slate-500">
              {{ 'profile.stats.testsPassedLabel' | transloco }}
            </dt>
            <dd class="text-2xl font-semibold text-slate-900" data-testid="profile-tests-passed">
              {{ s.testsPassed | number }}
            </dd>
          </div>
          <div class="rounded-xl border border-slate-200 bg-white p-4">
            <dt class="text-xs font-medium uppercase tracking-wide text-slate-500">
              {{ 'profile.stats.certificatesLabel' | transloco }}
            </dt>
            <dd
              class="text-2xl font-semibold text-slate-900"
              data-testid="profile-certificates-count"
            >
              {{ s.certificatesCount | number }}
            </dd>
          </div>
        </dl>
      }
    </section>

    <section class="mb-10" data-testid="profile-points-section">
      <h2 class="mb-4 text-xl font-semibold text-slate-900">
        {{ 'profile.points.heading' | transloco }}
      </h2>
      @if (pointsLoading()) {
        <p class="text-slate-600">{{ 'content.loading' | transloco }}</p>
      } @else if (pointsErrorCode()) {
        <p class="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900">
          {{ 'errors.' + pointsErrorCode() | transloco }}
        </p>
      } @else if (points().length === 0) {
        <p class="text-slate-600">{{ 'profile.points.empty' | transloco }}</p>
      } @else {
        <ul class="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white">
          @for (event of points(); track event.id) {
            <li class="flex items-center justify-between gap-3 px-4 py-3 text-sm">
              <div>
                <p class="font-medium text-slate-900">
                  {{ 'profile.points.source.' + event.sourceType | transloco }}
                </p>
                @if (event.reason) {
                  <p class="text-xs text-slate-500">{{ event.reason }}</p>
                }
                <p class="text-xs text-slate-400">{{ event.createdAt | date: 'mediumDate' }}</p>
              </div>
              <span
                class="font-semibold"
                [class.text-emerald-700]="event.points >= 0"
                [class.text-red-700]="event.points < 0"
              >
                {{ event.points > 0 ? '+' : '' }}{{ event.points }}
              </span>
            </li>
          }
        </ul>
        @if (pointsHasMore()) {
          <div class="mt-4">
            <button
              type="button"
              class="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50"
              [disabled]="pointsLoadingMore()"
              (click)="loadMorePoints()"
            >
              @if (pointsLoadingMore()) {
                {{ 'content.loading' | transloco }}
              } @else {
                {{ 'search.loadMore' | transloco }}
              }
            </button>
          </div>
        }
      }
    </section>

    <section class="mb-10" data-testid="profile-badges-section">
      <h2 class="mb-4 text-xl font-semibold text-slate-900">
        {{ 'profile.badges.heading' | transloco }}
      </h2>
      @if (badgesLoading()) {
        <p class="text-slate-600">{{ 'content.loading' | transloco }}</p>
      } @else if (badgesErrorCode()) {
        <p class="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900">
          {{ 'errors.' + badgesErrorCode() | transloco }}
        </p>
      } @else if (badges().length === 0) {
        <p class="text-slate-600">{{ 'profile.badges.empty' | transloco }}</p>
      } @else {
        <ul class="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          @for (badge of badges(); track badge.id) {
            <li class="rounded-xl border border-slate-200 bg-white p-4" data-testid="profile-badge">
              <p class="font-semibold text-slate-900" data-testid="profile-badge-name">
                {{ badge.name }}
              </p>
              <p class="mt-1 text-sm text-slate-600" data-testid="profile-badge-description">
                {{ badge.description }}
              </p>
              <p class="mt-2 text-xs text-slate-500">
                {{ 'profile.badges.pointsRewardValue' | transloco: { points: badge.pointsReward } }}
                · {{ badge.awardedAt | date: 'mediumDate' }}
              </p>
            </li>
          }
        </ul>
        @if (badgesHasMore()) {
          <div class="mt-4">
            <button
              type="button"
              class="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50"
              [disabled]="badgesLoadingMore()"
              (click)="loadMoreBadges()"
            >
              @if (badgesLoadingMore()) {
                {{ 'content.loading' | transloco }}
              } @else {
                {{ 'search.loadMore' | transloco }}
              }
            </button>
          </div>
        }
      }
    </section>

    <section data-testid="profile-certificates-section">
      <h2 class="mb-4 text-xl font-semibold text-slate-900">
        {{ 'profile.certificates.heading' | transloco }}
      </h2>
      @if (certificatesLoading()) {
        <p class="text-slate-600">{{ 'content.loading' | transloco }}</p>
      } @else if (certificatesErrorCode()) {
        <p class="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900">
          {{ 'errors.' + certificatesErrorCode() | transloco }}
        </p>
      } @else if (certificates().length === 0) {
        <p class="text-slate-600">{{ 'profile.certificates.empty' | transloco }}</p>
      } @else {
        <ul class="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white">
          @for (cert of certificates(); track cert.id) {
            @if (downloadState(cert.id); as dl) {
              <li class="space-y-2 px-4 py-4" data-testid="profile-certificate">
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p class="font-semibold text-slate-900" data-testid="profile-certificate-title">
                      {{ cert.title }}
                    </p>
                    <p class="text-xs text-slate-500">
                      <span data-testid="profile-certificate-code">{{ cert.code }}</span>
                      ·
                      {{ 'profile.certificates.issuedLabel' | transloco }}
                      {{ cert.issuedAt | date: 'mediumDate' }}
                    </p>
                  </div>
                  <button
                    type="button"
                    class="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-800 hover:bg-slate-50"
                    data-testid="profile-certificate-download"
                    [disabled]="dl.pending"
                    (click)="downloadCertificate(cert.id)"
                  >
                    @if (dl.pending) {
                      {{ 'profile.certificates.downloading' | transloco }}
                    } @else {
                      {{ 'profile.certificates.downloadButton' | transloco }}
                    }
                  </button>
                </div>
                @if (cert.revokedAt !== null) {
                  <p
                    class="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900"
                    data-testid="profile-certificate-revoked"
                  >
                    {{ 'profile.certificates.revokedBadge' | transloco }}
                    @if (cert.revocationReason) {
                      —
                      <span data-testid="profile-certificate-revocation-reason">{{
                        cert.revocationReason
                      }}</span>
                    }
                  </p>
                }
                @if (dl.errorCode; as downloadErrorCode) {
                  <p
                    class="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900"
                    data-testid="profile-certificate-download-error"
                  >
                    {{ 'errors.' + downloadErrorCode | transloco }}
                  </p>
                }
              </li>
            }
          }
        </ul>
        @if (certificatesHasMore()) {
          <div class="mt-4">
            <button
              type="button"
              class="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50"
              [disabled]="certificatesLoadingMore()"
              (click)="loadMoreCertificates()"
            >
              @if (certificatesLoadingMore()) {
                {{ 'content.loading' | transloco }}
              } @else {
                {{ 'search.loadMore' | transloco }}
              }
            </button>
          </div>
        }
      }
    </section>
  `,
})
export class ProfileComponent {
  private readonly scoringApi = inject(ScoringApiService);
  private readonly certificatesApi = inject(CertificatesApiService);
  private readonly teacherApplicationApi = inject(TeacherApplicationApiService);
  private readonly transloco = inject(TranslocoService);

  readonly statsLoading = signal(true);
  readonly statsErrorCode = signal<string | null>(null);
  readonly stats = signal<MeStatsResponse | null>(null);

  /** `null` while loading or on a load failure — the section stays hidden either way. */
  readonly becomeTeacherState = signal<BecomeTeacherState | null>(null);

  readonly points = signal<PointEvent[]>([]);
  readonly pointsLoading = signal(true);
  readonly pointsLoadingMore = signal(false);
  readonly pointsErrorCode = signal<string | null>(null);
  readonly pointsHasMore = signal(false);
  private pointsCursor: string | undefined;

  readonly badges = signal<UserBadge[]>([]);
  readonly badgesLoading = signal(true);
  readonly badgesLoadingMore = signal(false);
  readonly badgesErrorCode = signal<string | null>(null);
  readonly badgesHasMore = signal(false);
  private badgesCursor: string | undefined;

  readonly certificates = signal<Certificate[]>([]);
  readonly certificatesLoading = signal(true);
  readonly certificatesLoadingMore = signal(false);
  readonly certificatesErrorCode = signal<string | null>(null);
  readonly certificatesHasMore = signal(false);
  private certificatesCursor: string | undefined;

  private readonly downloadStates = signal<Record<string, DownloadState>>({});

  readonly downloadState = (certificateId: string): DownloadState =>
    this.downloadStates()[certificateId] ?? IDLE_DOWNLOAD;

  constructor() {
    void this.loadStats();
    void this.loadMorePoints();
    void this.loadMoreBadges();
    void this.loadMoreCertificates();
    void this.loadBecomeTeacherState();
  }

  private async loadStats(): Promise<void> {
    try {
      this.stats.set(await firstValueFrom(this.scoringApi.meStats()));
    } catch (error: unknown) {
      this.statsErrorCode.set(knowhubApiErrorCode(error));
    } finally {
      this.statsLoading.set(false);
    }
  }

  private async loadBecomeTeacherState(): Promise<void> {
    try {
      const application = await firstValueFrom(this.teacherApplicationApi.getMine());
      this.becomeTeacherState.set(application.status);
    } catch (error: unknown) {
      if (knowhubApiErrorCode(error) === 'NOT_FOUND') {
        this.becomeTeacherState.set('none');
      }
      // Any other failure leaves `becomeTeacherState` at `null` — the section stays
      // hidden (see the class doc comment).
    }
  }

  async loadMorePoints(): Promise<void> {
    if (this.pointsLoadingMore()) {
      return;
    }
    this.pointsLoadingMore.set(true);
    this.pointsErrorCode.set(null);
    try {
      const page = await firstValueFrom(
        this.scoringApi.mePoints(this.pointsCursor ? { cursor: this.pointsCursor } : {}),
      );
      this.points.update((prev) => [...prev, ...page.data]);
      this.pointsHasMore.set(page.meta.hasMore);
      this.pointsCursor = page.meta.nextCursor;
    } catch (error: unknown) {
      this.pointsErrorCode.set(knowhubApiErrorCode(error));
    } finally {
      this.pointsLoading.set(false);
      this.pointsLoadingMore.set(false);
    }
  }

  async loadMoreBadges(): Promise<void> {
    if (this.badgesLoadingMore()) {
      return;
    }
    this.badgesLoadingMore.set(true);
    this.badgesErrorCode.set(null);
    try {
      const locale = this.transloco.getActiveLang() as I18nLocale;
      const page = await firstValueFrom(
        this.scoringApi.meBadges(this.badgesCursor ? { cursor: this.badgesCursor } : {}, locale),
      );
      this.badges.update((prev) => [...prev, ...page.data]);
      this.badgesHasMore.set(page.meta.hasMore);
      this.badgesCursor = page.meta.nextCursor;
    } catch (error: unknown) {
      this.badgesErrorCode.set(knowhubApiErrorCode(error));
    } finally {
      this.badgesLoading.set(false);
      this.badgesLoadingMore.set(false);
    }
  }

  async loadMoreCertificates(): Promise<void> {
    if (this.certificatesLoadingMore()) {
      return;
    }
    this.certificatesLoadingMore.set(true);
    this.certificatesErrorCode.set(null);
    try {
      const page = await firstValueFrom(
        this.certificatesApi.listMine(
          this.certificatesCursor ? { cursor: this.certificatesCursor } : {},
        ),
      );
      this.certificates.update((prev) => [...prev, ...page.data]);
      this.certificatesHasMore.set(page.meta.hasMore);
      this.certificatesCursor = page.meta.nextCursor;
    } catch (error: unknown) {
      this.certificatesErrorCode.set(knowhubApiErrorCode(error));
    } finally {
      this.certificatesLoading.set(false);
      this.certificatesLoadingMore.set(false);
    }
  }

  async downloadCertificate(certificateId: string): Promise<void> {
    this.setDownloadState(certificateId, { pending: true, errorCode: null });
    try {
      const blob = await firstValueFrom(this.certificatesApi.download(certificateId));
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `${certificateId}.pdf`;
      anchor.click();
      URL.revokeObjectURL(url);
      this.setDownloadState(certificateId, { pending: false, errorCode: null });
    } catch (error: unknown) {
      // `download()` uses `responseType: 'blob'` (docs/05-API.md § Certificates), so a
      // failure body arrives as a Blob, not JSON — the sync reader can't see the code.
      this.setDownloadState(certificateId, {
        pending: false,
        errorCode: await knowhubApiErrorCodeAsync(error),
      });
    }
  }

  private setDownloadState(certificateId: string, state: DownloadState): void {
    this.downloadStates.update((prev) => ({ ...prev, [certificateId]: state }));
  }
}
