import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';

import { AuthStatusComponent } from './auth/auth-status.component';
import { NotificationBellComponent } from './features/notifications/notification-bell.component';
import { LangQueryParamsPipe } from './i18n/lang-query-params.pipe';
import { LanguageSwitcher } from './language-switcher/language-switcher';

@Component({
  selector: 'app-root',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    TranslocoPipe,
    LanguageSwitcher,
    RouterOutlet,
    RouterLink,
    RouterLinkActive,
    LangQueryParamsPipe,
    AuthStatusComponent,
    NotificationBellComponent,
  ],
  templateUrl: './app.html',
  styleUrl: './app.css',
})
export class App {
  /** Footer copyright year. Computed once per app instance — not reactive, matching
   * the rest of the shell (no clock ticking in the header/footer). */
  readonly currentYear = new Date().getFullYear();
}
