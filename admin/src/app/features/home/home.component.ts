import { ChangeDetectionStrategy, Component } from '@angular/core';
import { MatCardModule } from '@angular/material/card';
import { TranslocoPipe } from '@jsverse/transloco';

@Component({
  selector: 'app-home',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatCardModule, TranslocoPipe],
  template: `
    <mat-card class="max-w-lg">
      <mat-card-header>
        <mat-card-title>{{ 'common.appName' | transloco }}</mat-card-title>
      </mat-card-header>
      <mat-card-content class="pt-4 text-sm text-gray-600">
        {{ 'common.languageSwitcher.label' | transloco }}
      </mat-card-content>
    </mat-card>
  `,
})
export class HomeComponent {}
