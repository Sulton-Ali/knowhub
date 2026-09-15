import { ApplicationInitStatus, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { TranslocoService } from '@jsverse/transloco';

import { provideKnowhubI18n } from '../i18n/provide-knowhub-i18n';
import { LanguageSwitcherComponent } from './language-switcher.component';

describe('LanguageSwitcherComponent', () => {
  beforeEach(async () => {
    // `provideKnowhubI18n()`'s app initializer reads the persisted locale from
    // `localStorage` (`readStoredLocale`, `../i18n/locale-persistence.ts`) — clearing it
    // here keeps each test's starting active lang at the config default ('uz'),
    // independent of what a prior test in this suite persisted via `onLocaleChange`.
    localStorage.clear();
    await TestBed.configureTestingModule({
      imports: [LanguageSwitcherComponent],
      providers: [
        provideZonelessChangeDetection(),
        provideNoopAnimations(),
        ...provideKnowhubI18n(),
      ],
    }).compileComponents();
    await TestBed.inject(ApplicationInitStatus).donePromise;
  });

  it('creates and exposes translated language label', () => {
    const fixture = TestBed.createComponent(LanguageSwitcherComponent);
    const transloco = TestBed.inject(TranslocoService);
    fixture.detectChanges();

    expect(transloco.translate('common.languageSwitcher.label')).toBe('Til');
    expect(fixture.nativeElement.querySelector('select')).toBeTruthy();
  });

  it('switches active language when selection changes', () => {
    const fixture = TestBed.createComponent(LanguageSwitcherComponent);
    const transloco = TestBed.inject(TranslocoService);
    fixture.detectChanges();

    fixture.componentInstance.onLocaleChange('en');
    expect(transloco.getActiveLang()).toBe('en');
  });

  it('switches active language when the native select emits a change event', () => {
    const fixture = TestBed.createComponent(LanguageSwitcherComponent);
    const transloco = TestBed.inject(TranslocoService);
    fixture.detectChanges();

    const select: HTMLSelectElement = fixture.nativeElement.querySelector('select');
    select.value = 'en';
    select.dispatchEvent(new Event('change'));

    expect(transloco.getActiveLang()).toBe('en');
  });

  it('reflects a non-default persisted locale as the selected option on first render', async () => {
    // Same persistence mechanism `provideKnowhubI18n()`'s app initializer reads
    // (`../i18n/locale-persistence.ts`'s `readStoredLocale`). The outer `beforeEach`'s
    // app initializer already ran against the cleared key, so reconfigure a fresh
    // TestBed here to pick up 'en' at initializer time.
    localStorage.setItem('knowhub.admin.locale', 'en');
    TestBed.resetTestingModule();
    await TestBed.configureTestingModule({
      imports: [LanguageSwitcherComponent],
      providers: [
        provideZonelessChangeDetection(),
        provideNoopAnimations(),
        ...provideKnowhubI18n(),
      ],
    }).compileComponents();
    await TestBed.inject(ApplicationInitStatus).donePromise;

    const fixture = TestBed.createComponent(LanguageSwitcherComponent);
    const transloco = TestBed.inject(TranslocoService);
    fixture.detectChanges();

    expect(transloco.getActiveLang()).toBe('en');
    const select: HTMLSelectElement = fixture.nativeElement.querySelector('select');
    expect(select.value).toBe('en');
  });

  it('keeps the select in sync with the active language after it changes', () => {
    const fixture = TestBed.createComponent(LanguageSwitcherComponent);
    fixture.detectChanges();

    fixture.componentInstance.onLocaleChange('en');
    fixture.detectChanges();

    const select: HTMLSelectElement = fixture.nativeElement.querySelector('select');
    expect(select.value).toBe('en');
  });
});
