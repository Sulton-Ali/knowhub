import { DatePipe, DecimalPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import type { Certificate, MeStatsResponse, PointEvent, UserBadge } from '@knowhub/contracts';
import { type I18nLocale } from '@knowhub/i18n';
import { firstValueFrom } from 'rxjs';

import { CertificatesApiService } from '../../api/certificates-api.service';
import { knowhubApiErrorCode, knowhubApiErrorCodeAsync } from '../../api/knowhub-api-error';
import { ScoringApiService } from '../../api/scoring-api.service';
import { AuthSessionService } from '../../auth/auth-session.service';
import { TeacherStatusService } from '../../auth/teacher-status.service';
import { LangQueryParamsPipe } from '../../i18n/lang-query-params.pipe';

type DownloadState = { pending: boolean; errorCode: string | null };
const IDLE_DOWNLOAD: DownloadState = { pending: false, errorCode: null };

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
 * The lookup itself now lives in the shared `TeacherStatusService` (P7-T24) — the header's
 * `AuthStatusComponent` reads the same instance, so there is one fetch and one answer to
 * "is this caller a verified teacher", not two.
 *
 * The header row (avatar initials, name, email) reads `AuthSessionService#session` — the
 * same already-hydrated session the header/guard depend on, not a new fetch. There is no
 * "joined" date here: `AuthSessionUser` carries no `createdAt` (better-auth's own session
 * shape, ADR-003), so the design's "· joined <date>" segment is simply omitted rather than
 * inventing a fetch this page has no other reason to make (phase-7.5/D5 ruling).
 */
@Component({
  selector: 'app-profile',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, DatePipe, DecimalPipe, RouterLink, LangQueryParamsPipe],
  template: `
    <div class="mb-8 flex flex-wrap items-start justify-between gap-4">
      <div class="flex items-center gap-4" data-testid="profile-header">
        <span
          class="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-accent-subtle text-lg font-semibold text-accent"
          aria-hidden="true"
        >
          {{ initials() }}
        </span>
        <div>
          <h1 class="text-2xl font-semibold tracking-tight text-ink">{{ displayName() }}</h1>
          @if (email(); as userEmail) {
            <p class="font-mono text-sm text-muted" data-testid="profile-email">{{ userEmail }}</p>
          }
        </div>
      </div>

      @if (becomeTeacherState(); as state) {
        @if (state !== 'verified') {
          <div
            class="flex items-center gap-3 rounded-card border border-border bg-surface px-4 py-2.5 shadow-card"
            data-testid="profile-become-teacher"
          >
            <svg
              width="18"
              height="18"
              viewBox="0 0 18 18"
              fill="none"
              class="text-accent"
              aria-hidden="true"
            >
              <path
                d="M9 2 L11 6.5 L16 7 L12.5 10.5 L13.5 15.5 L9 13 L4.5 15.5 L5.5 10.5 L2 7 L7 6.5 Z"
                stroke="currentColor"
                stroke-width="1.5"
              />
            </svg>
            <div class="flex flex-col">
              <span class="text-sm font-semibold text-ink">
                {{ 'profile.becomeTeacher.heading' | transloco }}
              </span>
              <a
                routerLink="/apply-to-teach"
                [queryParams]="null | langQueryParams"
                class="text-xs font-medium text-accent hover:text-accent-hover"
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
          </div>
        }
      }
    </div>

    <section class="mb-10" data-testid="profile-stats">
      @if (statsLoading()) {
        <p class="text-sm text-muted">{{ 'content.loading' | transloco }}</p>
      } @else if (statsErrorCode()) {
        <p class="rounded-control border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {{ 'errors.' + statsErrorCode() | transloco }}
        </p>
      } @else if (stats(); as s) {
        <dl class="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
          <div class="rounded-card border border-border bg-surface p-4 shadow-card">
            <dt class="text-xs font-medium text-muted">
              {{ 'profile.stats.pointsLabel' | transloco }}
            </dt>
            <dd
              class="mt-1 text-2xl font-semibold tracking-tight text-accent"
              data-testid="profile-points-total"
            >
              {{ s.totalPoints | number }}
            </dd>
          </div>
          <div class="rounded-card border border-border bg-surface p-4 shadow-card">
            <dt class="text-xs font-medium text-muted">
              {{ 'profile.stats.rankLabel' | transloco }}
            </dt>
            <dd
              class="mt-1 text-2xl font-semibold tracking-tight text-ink"
              data-testid="profile-rank"
            >
              @if (s.rank !== null) {
                {{ s.rank | number }}
              } @else {
                <span class="text-base font-normal text-faint">{{
                  'profile.stats.rankPlaceholder' | transloco
                }}</span>
              }
            </dd>
          </div>
          <div class="rounded-card border border-border bg-surface p-4 shadow-card">
            <dt class="text-xs font-medium text-muted">
              {{ 'profile.stats.testsAttemptedLabel' | transloco }}
            </dt>
            <dd
              class="mt-1 text-2xl font-semibold tracking-tight text-ink"
              data-testid="profile-tests-attempted"
            >
              {{ s.testsAttempted | number }}
            </dd>
          </div>
          <div class="rounded-card border border-border bg-surface p-4 shadow-card">
            <dt class="text-xs font-medium text-muted">
              {{ 'profile.stats.testsPassedLabel' | transloco }}
            </dt>
            <dd
              class="mt-1 text-2xl font-semibold tracking-tight text-ink"
              data-testid="profile-tests-passed"
            >
              {{ s.testsPassed | number }}
            </dd>
          </div>
          <div class="rounded-card border border-border bg-surface p-4 shadow-card">
            <dt class="text-xs font-medium text-muted">
              {{ 'profile.stats.certificatesLabel' | transloco }}
            </dt>
            <dd
              class="mt-1 text-2xl font-semibold tracking-tight text-ink"
              data-testid="profile-certificates-count"
            >
              {{ s.certificatesCount | number }}
            </dd>
          </div>
        </dl>
      }
    </section>

    <div class="grid gap-6 lg:grid-cols-[1.4fr_1fr]">
      <div class="flex flex-col gap-6">
        <section
          class="rounded-card border border-border bg-surface p-6 shadow-card"
          data-testid="profile-badges-section"
        >
          <h2 class="mb-4 text-base font-semibold text-ink">
            {{ 'profile.badges.heading' | transloco }}
          </h2>
          @if (badgesLoading()) {
            <p class="text-sm text-muted">{{ 'content.loading' | transloco }}</p>
          } @else if (badgesErrorCode()) {
            <p
              class="rounded-control border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
            >
              {{ 'errors.' + badgesErrorCode() | transloco }}
            </p>
          } @else if (badges().length === 0) {
            <p class="text-sm text-muted">{{ 'profile.badges.empty' | transloco }}</p>
          } @else {
            <ul class="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
              @for (badge of badges(); track badge.id) {
                <li
                  class="flex flex-col items-start gap-2 rounded-control border border-subtle p-3.5"
                  data-testid="profile-badge"
                >
                  <span
                    class="flex h-9 w-9 items-center justify-center rounded-full bg-accent-subtle text-accent"
                    aria-hidden="true"
                  >
                    <svg width="16" height="16" viewBox="0 0 18 18" fill="none">
                      <path
                        d="M9 2 L11 6.5 L16 7 L12.5 10.5 L13.5 15.5 L9 13 L4.5 15.5 L5.5 10.5 L2 7 L7 6.5 Z"
                        stroke="currentColor"
                        stroke-width="1.5"
                      />
                    </svg>
                  </span>
                  <p class="text-sm font-semibold text-ink" data-testid="profile-badge-name">
                    {{ badge.name }}
                  </p>
                  <p class="text-xs text-faint" data-testid="profile-badge-description">
                    {{ badge.description }}
                  </p>
                  <p class="text-xs text-faint">
                    {{
                      'profile.badges.pointsRewardValue' | transloco: { points: badge.pointsReward }
                    }}
                    · {{ badge.awardedAt | date: 'mediumDate' }}
                  </p>
                </li>
              }
            </ul>
            @if (badgesHasMore()) {
              <div class="mt-4">
                <button
                  type="button"
                  class="rounded-control border border-border bg-surface px-3 py-1.5 text-sm font-medium text-muted hover:bg-page hover:text-ink disabled:opacity-50"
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

        <section
          class="rounded-card border border-border bg-surface p-6 shadow-card"
          data-testid="profile-certificates-section"
        >
          <h2 class="mb-3.5 text-base font-semibold text-ink">
            {{ 'profile.certificates.heading' | transloco }}
          </h2>
          @if (certificatesLoading()) {
            <p class="text-sm text-muted">{{ 'content.loading' | transloco }}</p>
          } @else if (certificatesErrorCode()) {
            <p
              class="rounded-control border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
            >
              {{ 'errors.' + certificatesErrorCode() | transloco }}
            </p>
          } @else if (certificates().length === 0) {
            <p class="text-sm text-muted">{{ 'profile.certificates.empty' | transloco }}</p>
          } @else {
            <ul class="divide-y divide-subtle">
              @for (cert of certificates(); track cert.id) {
                @if (downloadState(cert.id); as dl) {
                  <li
                    class="space-y-2 py-3.5 first:pt-0 last:pb-0"
                    data-testid="profile-certificate"
                  >
                    <div class="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <div class="flex flex-wrap items-center gap-2">
                          <p
                            class="text-sm font-medium text-ink"
                            data-testid="profile-certificate-title"
                          >
                            {{ cert.title }}
                          </p>
                          @if (cert.revokedAt !== null) {
                            <span
                              class="inline-flex items-center rounded-full border border-red-200 bg-red-50 px-2 py-0.5 text-[11px] font-medium text-red-800"
                              data-testid="profile-certificate-revoked"
                            >
                              {{ 'profile.certificates.revokedBadge' | transloco }}
                            </span>
                          }
                        </div>
                        <p class="font-mono text-xs text-faint">
                          <span data-testid="profile-certificate-code">{{ cert.code }}</span>
                          ·
                          {{ 'profile.certificates.issuedLabel' | transloco }}
                          {{ cert.issuedAt | date: 'mediumDate' }}
                        </p>
                      </div>
                      <button
                        type="button"
                        class="inline-flex items-center gap-1.5 rounded-control border border-border bg-surface px-3 py-1.5 text-sm font-medium text-muted hover:bg-page hover:text-ink disabled:opacity-50"
                        data-testid="profile-certificate-download"
                        [disabled]="dl.pending"
                        (click)="downloadCertificate(cert.id)"
                      >
                        <svg
                          width="13"
                          height="13"
                          viewBox="0 0 16 16"
                          fill="none"
                          aria-hidden="true"
                        >
                          <path d="M8 2.5 V10.5" stroke="currentColor" stroke-width="1.5" />
                          <path
                            d="M4.5 7.5 L8 11 L11.5 7.5"
                            stroke="currentColor"
                            stroke-width="1.5"
                          />
                          <path d="M3 13.5 H13" stroke="currentColor" stroke-width="1.5" />
                        </svg>
                        @if (dl.pending) {
                          {{ 'profile.certificates.downloading' | transloco }}
                        } @else {
                          {{ 'profile.certificates.downloadButton' | transloco }}
                        }
                      </button>
                    </div>
                    @if (cert.revokedAt !== null && cert.revocationReason) {
                      <p class="text-xs text-muted">
                        <span data-testid="profile-certificate-revocation-reason">{{
                          cert.revocationReason
                        }}</span>
                      </p>
                    }
                    @if (dl.errorCode; as downloadErrorCode) {
                      <p
                        class="rounded-control border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900"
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
                  class="rounded-control border border-border bg-surface px-3 py-1.5 text-sm font-medium text-muted hover:bg-page hover:text-ink disabled:opacity-50"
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
      </div>

      <section
        class="self-start rounded-card border border-border bg-surface p-6 shadow-card"
        data-testid="profile-points-section"
      >
        <h2 class="mb-2 text-base font-semibold text-ink">
          {{ 'profile.points.heading' | transloco }}
        </h2>
        @if (pointsLoading()) {
          <p class="text-sm text-muted">{{ 'content.loading' | transloco }}</p>
        } @else if (pointsErrorCode()) {
          <p class="rounded-control border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
            {{ 'errors.' + pointsErrorCode() | transloco }}
          </p>
        } @else if (points().length === 0) {
          <p class="text-sm text-muted">{{ 'profile.points.empty' | transloco }}</p>
        } @else {
          <ul class="divide-y divide-subtle">
            @for (event of points(); track event.id) {
              <li class="flex items-center justify-between gap-3 py-2.5">
                <div>
                  <p class="text-sm font-medium text-ink">
                    {{ 'profile.points.source.' + event.sourceType | transloco }}
                  </p>
                  @if (event.reason) {
                    <p class="text-xs text-faint">
                      {{ event.reason }} · {{ event.createdAt | date: 'mediumDate' }}
                    </p>
                  } @else {
                    <p class="text-xs text-faint">{{ event.createdAt | date: 'mediumDate' }}</p>
                  }
                </div>
                <span
                  class="font-mono text-sm font-medium"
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
                class="rounded-control border border-border bg-surface px-3 py-1.5 text-sm font-medium text-muted hover:bg-page hover:text-ink disabled:opacity-50"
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
    </div>
  `,
})
export class ProfileComponent {
  private readonly scoringApi = inject(ScoringApiService);
  private readonly certificatesApi = inject(CertificatesApiService);
  private readonly teacherStatus = inject(TeacherStatusService);
  private readonly transloco = inject(TranslocoService);
  private readonly auth = inject(AuthSessionService);

  /** Header row — read from the already-hydrated session, never a new fetch (see class
   * doc comment). `''`/`null` only in the theoretical gap before the guard-enforced
   * session lands; every real render has a signed-in user. */
  readonly displayName = computed(() => this.auth.session()?.user.name ?? '');
  readonly email = computed(() => this.auth.session()?.user.email ?? null);

  /** Avatar chip text — same "up to 2 characters, name first, email local-part fallback"
   * rule as the header's `AuthStatusComponent#initials` (kept as a small local copy: that
   * component is out of this task's file scope, and the rule is a couple of lines). */
  readonly initials = computed(() => {
    const user = this.auth.session()?.user;
    if (!user) {
      return '';
    }
    const nameParts = user.name.trim().split(/\s+/).filter(Boolean);
    if (nameParts.length > 0) {
      return nameParts
        .slice(0, 2)
        .map((part) => part[0])
        .join('')
        .toUpperCase();
    }
    const localPart = user.email.split('@')[0] ?? user.email;
    return localPart.slice(0, 2).toUpperCase();
  });

  readonly statsLoading = signal(true);
  readonly statsErrorCode = signal<string | null>(null);
  readonly stats = signal<MeStatsResponse | null>(null);

  /** `null` while loading or on a load failure — the section stays hidden either way.
   * Backed by the shared `TeacherStatusService` (P7-T24), not a page-local fetch. */
  readonly becomeTeacherState = this.teacherStatus.status;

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
