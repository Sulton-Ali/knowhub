import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink, RouterOutlet } from '@angular/router';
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
    LangQueryParamsPipe,
    AuthStatusComponent,
    NotificationBellComponent,
  ],
  templateUrl: './app.html',
  styleUrl: './app.css',
})
export class App {}
