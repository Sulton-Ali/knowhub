import { Component, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';

import { PageHeaderComponent } from './page-header.component';

@Component({
  imports: [PageHeaderComponent],
  template: `
    <kh-page-header [heading]="heading" [subtitle]="subtitle">
      <button khActions type="button">Add root</button>
    </kh-page-header>
  `,
})
class HostWithSubtitleComponent {
  heading = 'Categories';
  subtitle = 'Manage the catalogue';
}

@Component({
  imports: [PageHeaderComponent],
  template: `<kh-page-header heading="Badges" />`,
})
class HostWithoutSubtitleComponent {}

describe('PageHeaderComponent', () => {
  it('renders the title and subtitle and projects khActions content', () => {
    TestBed.configureTestingModule({
      imports: [HostWithSubtitleComponent],
      providers: [provideZonelessChangeDetection()],
    });
    const fixture = TestBed.createComponent(HostWithSubtitleComponent);
    fixture.detectChanges();

    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('h1')?.textContent?.trim()).toBe('Categories');
    expect(root.querySelector('p')?.textContent?.trim()).toBe('Manage the catalogue');
    expect(root.querySelector('button')?.textContent?.trim()).toBe('Add root');
  });

  it('omits the subtitle paragraph when none is given', () => {
    TestBed.configureTestingModule({
      imports: [HostWithoutSubtitleComponent],
      providers: [provideZonelessChangeDetection()],
    });
    const fixture = TestBed.createComponent(HostWithoutSubtitleComponent);
    fixture.detectChanges();

    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('h1')?.textContent?.trim()).toBe('Badges');
    expect(root.querySelector('p')).toBeNull();
  });
});
