import { ChangeDetectionStrategy, Component } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';

import { LanguageSwitcher } from './language-switcher/language-switcher';

@Component({
  selector: 'app-root',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, LanguageSwitcher],
  templateUrl: './app.html',
  styleUrl: './app.css',
})
export class App {}
