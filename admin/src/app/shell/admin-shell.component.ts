import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterLink, RouterOutlet } from '@angular/router';
import { MatToolbarModule } from '@angular/material/toolbar';
import { TranslocoPipe } from '@jsverse/transloco';

import { LanguageSwitcherComponent } from './language-switcher.component';
import { AuthSessionService } from '../auth/auth-session.service';
import { AuthStatusComponent } from '../auth/auth-status.component';

@Component({
  selector: 'app-admin-shell',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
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
        @if (session()) {
          <a routerLink="/" class="text-sm font-medium">
            {{ 'dashboard.navLink' | transloco }}
          </a>
          <a routerLink="/moderation" class="text-sm font-medium">
            {{ 'moderation.navLink' | transloco }}
          </a>
          <a routerLink="/taxonomy/categories" class="text-sm font-medium">
            {{ 'taxonomyAdmin.categories.navLink' | transloco }}
          </a>
          <a routerLink="/taxonomy/tags" class="text-sm font-medium">
            {{ 'taxonomyAdmin.tags.navLink' | transloco }}
          </a>
          <a routerLink="/badges" class="text-sm font-medium">
            {{ 'badgesAdmin.navLink' | transloco }}
          </a>
          <a routerLink="/people/applications" class="text-sm font-medium">
            {{ 'teacherApplications.navLink' | transloco }}
          </a>
          <a routerLink="/people/reports" class="text-sm font-medium">
            {{ 'reports.navLink' | transloco }}
          </a>
          <a routerLink="/people/users" class="text-sm font-medium">
            {{ 'roles.navLink' | transloco }}
          </a>
        }
        <app-auth-status />
        <app-language-switcher />
      </mat-toolbar>
      <main class="flex flex-1 flex-col p-6">
        <router-outlet />
      </main>
    </div>
  `,
})
export class AdminShellComponent {
  private readonly auth = inject(AuthSessionService);
  readonly session = this.auth.session;
}
