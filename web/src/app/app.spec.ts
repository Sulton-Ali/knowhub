import { provideHttpClient } from '@angular/common/http';
import { ApplicationInitStatus, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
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
        provideHttpClient(),
        ...provideKnowhubI18n(),
      ],
    }).compileComponents();
    await TestBed.inject(ApplicationInitStatus).donePromise;
  });

  it('should create the app', () => {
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

  it('renders the header search affordance and the footer nav (phase-7.5/D1)', async () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    await new Promise((resolve) => setTimeout(resolve, 0));
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;

    expect(host.querySelector('header a[href^="/search"]')).not.toBeNull();
    expect(host.querySelector('footer a[href^="/content"]')).not.toBeNull();
    expect(host.querySelector('footer')?.textContent).toContain('KnowHub');
  });
});
