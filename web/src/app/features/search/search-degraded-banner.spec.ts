import { ApplicationInitStatus, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';

import { provideKnowhubI18n } from '../../i18n/provide-knowhub-i18n';
import { SearchDegradedBannerComponent } from './search-degraded-banner.component';

describe('SearchDegradedBannerComponent', () => {
  it('shows the degraded banner when meta.degraded is true', async () => {
    await TestBed.configureTestingModule({
      imports: [SearchDegradedBannerComponent],
      providers: [provideZonelessChangeDetection(), ...provideKnowhubI18n()],
    }).compileComponents();
    await TestBed.inject(ApplicationInitStatus).donePromise;

    const fixture = TestBed.createComponent(SearchDegradedBannerComponent);
    fixture.componentRef.setInput('degraded', true);
    fixture.detectChanges();

    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('[role="status"]')?.textContent?.length).toBeGreaterThan(0);
  });

  it('hides the banner when degraded is false', async () => {
    await TestBed.configureTestingModule({
      imports: [SearchDegradedBannerComponent],
      providers: [provideZonelessChangeDetection(), ...provideKnowhubI18n()],
    }).compileComponents();
    await TestBed.inject(ApplicationInitStatus).donePromise;

    const fixture = TestBed.createComponent(SearchDegradedBannerComponent);
    fixture.componentRef.setInput('degraded', false);
    fixture.detectChanges();

    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('[role="status"]')).toBeNull();
  });
});
