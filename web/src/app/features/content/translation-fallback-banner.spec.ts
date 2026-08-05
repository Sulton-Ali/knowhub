import { ApplicationInitStatus, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { TranslocoService } from '@jsverse/transloco';

import { provideKnowhubI18n } from '../../i18n/provide-knowhub-i18n';
import { TranslationFallbackBannerComponent } from './translation-fallback-banner.component';

describe('TranslationFallbackBannerComponent', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [TranslationFallbackBannerComponent],
      providers: [provideZonelessChangeDetection(), ...provideKnowhubI18n()],
    }).compileComponents();
    await TestBed.inject(ApplicationInitStatus).donePromise;
  });

  it('hides when translationFallback is false', () => {
    const fixture = TestBed.createComponent(TranslationFallbackBannerComponent);
    fixture.componentRef.setInput('translationFallback', false);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[role="status"]')).toBeNull();
  });

  it('shows when translationFallback is true', () => {
    const transloco = TestBed.inject(TranslocoService);
    transloco.setActiveLang('en');
    expect(transloco.translate('content.translationFallback')).toContain(
      'not available in your language',
    );

    const fixture = TestBed.createComponent(TranslationFallbackBannerComponent);
    fixture.componentRef.setInput('translationFallback', true);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[role="status"]')).toBeTruthy();
  });
});
