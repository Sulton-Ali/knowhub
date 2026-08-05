import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';

@Component({
  selector: 'app-home',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, RouterLink],
  template: `
    <h1 class="text-3xl font-semibold tracking-tight">{{ 'common.appName' | transloco }}</h1>
    <p class="mt-4">
      <a
        routerLink="/content"
        class="text-base font-medium text-slate-800 underline decoration-slate-300 underline-offset-4 hover:decoration-slate-600"
      >
        {{ 'content.feedLink' | transloco }}
      </a>
    </p>
  `,
})
export class HomeComponent {}
