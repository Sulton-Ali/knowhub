import { ApplicationInitStatus, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { TranslocoService } from '@jsverse/transloco';
import { I18N_LOCALES } from '@knowhub/i18n';
import { describe, expect, it, vi } from 'vitest';

import { provideKnowhubI18n } from '../i18n/provide-knowhub-i18n';
import { LanguageSwitcher } from './language-switcher';

describe('LanguageSwitcher', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [LanguageSwitcher],
      providers: [
        provideZonelessChangeDetection(),
        ...provideKnowhubI18n(),
        { provide: Router, useValue: { navigate: vi.fn().mockResolvedValue(true) } },
      ],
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

  it('shows the active locale as an uppercase code (phase-7.5/D1 trigger)', () => {
    const fixture = TestBed.createComponent(LanguageSwitcher);
    const transloco = TestBed.inject(TranslocoService);

    transloco.setActiveLang('ru');
    expect(fixture.componentInstance.activeLangCode()).toBe('RU');

    fixture.componentInstance.select('en');
    expect(fixture.componentInstance.activeLangCode()).toBe('EN');
  });

  it('hides the active-lang text label below md, keeping only the icon trigger (phase-7.5/F13)', () => {
    const fixture = TestBed.createComponent(LanguageSwitcher);
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    const label = host.querySelector('button span');

    expect(label?.className).toContain('hidden');
    expect(label?.className).toContain('md:inline');
  });

  it('keeps a non-empty aria-label on the trigger — the only accessible name once the text label is hidden (phase-7.5/F13)', async () => {
    const fixture = TestBed.createComponent(LanguageSwitcher);
    fixture.detectChanges();
    await new Promise((resolve) => setTimeout(resolve, 0));
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    const button = host.querySelector('button');

    expect(button?.getAttribute('aria-label')).toBeTruthy();
  });

  it('merges lang into the router query params on select', () => {
    const fixture = TestBed.createComponent(LanguageSwitcher);
    const router = TestBed.inject(Router);

    fixture.componentInstance.select('ru');

    expect(router.navigate).toHaveBeenCalledWith([], {
      queryParams: { lang: 'ru' },
      queryParamsHandling: 'merge',
    });
  });
});
