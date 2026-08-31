import { isPlatformBrowser } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  PLATFORM_ID,
  signal,
} from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { type I18nLocale } from '@knowhub/i18n';
import { firstValueFrom } from 'rxjs';

import { AttemptsApiService } from '../../api/attempts-api.service';
import { knowhubApiErrorCode } from '../../api/knowhub-api-error';
import { redirectToSignIn } from './redirect-to-sign-in';

/**
 * `/tests/:testId/attempt` — starts an attempt and hands over to the take screen.
 *
 * Starting is a `POST`, so it gets its own route rather than living on a refreshable URL:
 * the redirect to `/attempts/:attemptId` uses `replaceUrl`, so a refresh reloads the paper
 * (a `GET`) instead of trying to start a second attempt.
 *
 * The route is `RenderMode.Client` (`app.routes.server.ts`). The platform check below is a
 * second lock on the same door: a write must never fire during prerender or SSR.
 */
@Component({
  selector: 'app-attempt-start',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, TranslocoPipe],
  template: `
    @if (errorCode()) {
      <div class="mx-auto max-w-xl space-y-4">
        <p class="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900">
          {{ errorMessageKey() | transloco }}
        </p>
        <a routerLink="/" class="text-sm font-medium text-slate-700 hover:underline">
          {{ 'common.backHome' | transloco }}
        </a>
      </div>
    } @else {
      <p class="text-slate-600">{{ 'attempt.starting' | transloco }}</p>
    }
  `,
})
export class AttemptStartComponent {
  private readonly api = inject(AttemptsApiService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly transloco = inject(TranslocoService);
  private readonly platformId = inject(PLATFORM_ID);

  readonly errorCode = signal<string | null>(null);
  readonly errorMessageKey = computed(() => `errors.${this.errorCode() ?? 'INTERNAL_ERROR'}`);

  constructor() {
    if (!isPlatformBrowser(this.platformId)) {
      return;
    }
    const testId = this.route.snapshot.paramMap.get('testId') ?? '';
    if (testId === '') {
      this.errorCode.set('NOT_FOUND');
      return;
    }
    void this.startAttempt(testId);
  }

  private async startAttempt(testId: string): Promise<void> {
    const locale = this.transloco.getActiveLang() as I18nLocale;
    try {
      const attempt = await firstValueFrom(this.api.start(testId, locale));
      await this.router.navigate(['/attempts', attempt.attemptId], { replaceUrl: true });
    } catch (error) {
      const code = knowhubApiErrorCode(error);
      if (code === 'UNAUTHENTICATED') {
        redirectToSignIn(this.router);
        return;
      }
      this.errorCode.set(code);
    }
  }
}
