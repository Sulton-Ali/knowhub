import { ApplicationInitStatus, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import { TranslocoService } from '@jsverse/transloco';

import { provideKnowhubI18n } from './i18n/provide-knowhub-i18n';
import { App } from './app';

describe('App', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [App],
      providers: [
        provideZonelessChangeDetection(),
        provideRouter([]),
        provideNoopAnimations(),
        ...provideKnowhubI18n(),
      ],
    }).compileComponents();
    await TestBed.inject(ApplicationInitStatus).donePromise;
  });

  it('creates the root component', () => {
    const fixture = TestBed.createComponent(App);
    expect(fixture.componentInstance).toBeTruthy();
  });

  it('renders shared i18n strings for the active locale', () => {
    const transloco = TestBed.inject(TranslocoService);

    transloco.setActiveLang('uz');
    expect(transloco.translate('common.languageSwitcher.label')).toBe('Til');
    expect(transloco.translate('common.appName')).toBe('KnowHub');

    transloco.setActiveLang('en');
    expect(transloco.translate('common.languageSwitcher.label')).toBe('Language');
  });
});
