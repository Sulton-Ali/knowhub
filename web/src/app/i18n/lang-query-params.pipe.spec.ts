import { ApplicationInitStatus, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TranslocoService } from '@jsverse/transloco';
import { describe, expect, it } from 'vitest';

import { provideKnowhubI18n } from './provide-knowhub-i18n';
import { LangQueryParamsPipe } from './lang-query-params.pipe';

describe('LangQueryParamsPipe', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      providers: [provideZonelessChangeDetection(), ...provideKnowhubI18n(), LangQueryParamsPipe],
    }).compileComponents();
    await TestBed.inject(ApplicationInitStatus).donePromise;
  });

  it('reflects the active Transloco locale as lang query param', () => {
    const pipe = TestBed.inject(LangQueryParamsPipe);
    const transloco = TestBed.inject(TranslocoService);

    expect(pipe.transform()).toEqual({ lang: 'uz' });

    transloco.setActiveLang('ru');
    expect(pipe.transform()).toEqual({ lang: 'ru' });
  });
});
