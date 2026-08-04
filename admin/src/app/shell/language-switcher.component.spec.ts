import { ApplicationInitStatus, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { TranslocoService } from '@jsverse/transloco';

import { provideKnowhubI18n } from '../i18n/provide-knowhub-i18n';
import { LanguageSwitcherComponent } from './language-switcher.component';

describe('LanguageSwitcherComponent', () => {
  beforeEach(async () => {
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
    expect(fixture.nativeElement.querySelector('mat-select')).toBeTruthy();
  });

  it('switches active language when selection changes', () => {
    const fixture = TestBed.createComponent(LanguageSwitcherComponent);
    const transloco = TestBed.inject(TranslocoService);
    fixture.detectChanges();

    fixture.componentInstance.onLocaleChange('en');
    expect(transloco.getActiveLang()).toBe('en');
  });
});
