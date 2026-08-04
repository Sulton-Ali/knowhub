import { ApplicationInitStatus } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TranslocoService } from '@jsverse/transloco';

import { provideKnowhubI18n } from './provide-knowhub-i18n';

describe('provideKnowhubI18n', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      providers: [...provideKnowhubI18n()],
    }).compileComponents();
    await TestBed.inject(ApplicationInitStatus).donePromise;
  });

  it('loads uz, ru, and en translation trees from @knowhub/i18n', async () => {
    const transloco = TestBed.inject(TranslocoService);

    transloco.setActiveLang('uz');
    expect(transloco.translate('common.languageSwitcher.label')).toBe('Til');

    transloco.setActiveLang('en');
    expect(transloco.translate('common.languageSwitcher.label')).toBe('Language');

    transloco.setActiveLang('ru');
    expect(transloco.translate('common.languageSwitcher.label')).toBe('Язык');
  });
});
