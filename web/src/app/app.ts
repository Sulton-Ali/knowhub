import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';

import { AuthStatusComponent } from './auth/auth-status.component';
import { LanguageSwitcher } from './language-switcher/language-switcher';

@Component({
  selector: 'app-root',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, LanguageSwitcher, RouterOutlet, AuthStatusComponent],
  templateUrl: './app.html',
  styleUrl: './app.css',
})
export class App {}
