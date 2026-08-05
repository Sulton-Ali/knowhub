import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { MatToolbarModule } from '@angular/material/toolbar';
import { TranslocoPipe } from '@jsverse/transloco';

import { LanguageSwitcherComponent } from './language-switcher.component';
import { AuthStatusComponent } from '../auth/auth-status.component';

@Component({
  selector: 'app-admin-shell',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterOutlet,
    MatToolbarModule,
    TranslocoPipe,
    LanguageSwitcherComponent,
    AuthStatusComponent,
  ],
  template: `
    <div class="flex min-h-screen flex-col">
      <mat-toolbar color="primary" class="gap-4">
        <span class="flex-1 text-lg font-medium">{{ 'common.appName' | transloco }}</span>
        <app-auth-status />
        <app-language-switcher />
      </mat-toolbar>
      <main class="flex flex-1 flex-col p-6">
        <router-outlet />
      </main>
    </div>
  `,
})
export class AdminShellComponent {}
