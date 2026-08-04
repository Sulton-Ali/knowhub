import { ApplicationInitStatus, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TranslocoService } from '@jsverse/transloco';
import { I18N_LOCALES } from '@knowhub/i18n';

import { provideKnowhubI18n } from '../i18n/provide-knowhub-i18n';
import { LanguageSwitcher } from './language-switcher';

describe('LanguageSwitcher', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [LanguageSwitcher],
      providers: [provideZonelessChangeDetection(), ...provideKnowhubI18n()],
    }).compileComponents();
    await TestBed.inject(ApplicationInitStatus).donePromise;
  });

  it('lists all configured locales', () => {
    expect(I18N_LOCALES).toEqual(['uz', 'ru', 'en']);
  });

  it('switches active language without rebuild', () => {
    const fixture = TestBed.createComponent(LanguageSwitcher);
    const transloco = TestBed.inject(TranslocoService);

    expect(transloco.getActiveLang()).toBe('uz');
    expect(transloco.translate('common.languageSwitcher.label')).toBe('Til');

    fixture.componentInstance.select('en');
    expect(transloco.getActiveLang()).toBe('en');
    expect(transloco.translate('common.languageSwitcher.label')).toBe('Language');
  });
});
