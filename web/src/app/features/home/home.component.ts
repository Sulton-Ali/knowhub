import { ChangeDetectionStrategy, Component } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';

@Component({
  selector: 'app-home',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe],
  template: `
    <h1 class="text-3xl font-semibold tracking-tight">{{ 'common.appName' | transloco }}</h1>
  `,
})
export class HomeComponent {}
