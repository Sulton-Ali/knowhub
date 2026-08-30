import { ApplicationInitStatus, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { ContentGalleryItem } from '@knowhub/contracts';
import { describe, expect, it } from 'vitest';

import { ContentGalleryComponent } from './content-gallery.component';

const images: ContentGalleryItem[] = [
  {
    mediaId: '0192b2e0-0000-7000-8000-000000000010',
    sortOrder: 0,
    blurhash: null,
    variants: [{ label: 'sm', format: 'jpeg', url: 'https://cdn.example/a.jpeg' }],
    caption: { uz: 'Birinchi rasm' },
  },
  {
    mediaId: '0192b2e0-0000-7000-8000-000000000011',
    sortOrder: 1,
    blurhash: null,
    variants: [{ label: 'sm', format: 'jpeg', url: 'https://cdn.example/b.jpeg' }],
    caption: {},
  },
];

describe('ContentGalleryComponent', () => {
  it('renders one figure per image, ordered, with a caption where one resolves', async () => {
    await TestBed.configureTestingModule({
      imports: [ContentGalleryComponent],
      providers: [provideZonelessChangeDetection()],
    }).compileComponents();
    await TestBed.inject(ApplicationInitStatus).donePromise;

    const fixture = TestBed.createComponent(ContentGalleryComponent);
    fixture.componentRef.setInput('images', images);
    fixture.componentRef.setInput('locale', 'uz');
    fixture.detectChanges();

    const figures = fixture.nativeElement.querySelectorAll('figure');
    expect(figures.length).toBe(2);

    const captions = fixture.nativeElement.querySelectorAll('figcaption');
    expect(captions.length).toBe(1);
    expect(captions[0]?.textContent?.trim()).toBe('Birinchi rasm');

    const imgs = fixture.nativeElement.querySelectorAll('img');
    expect(imgs[0]?.getAttribute('alt')).toBe('Birinchi rasm');
    expect(imgs[1]?.getAttribute('alt')).toBe('');
  });

  it('renders nothing for an empty gallery', async () => {
    await TestBed.configureTestingModule({
      imports: [ContentGalleryComponent],
      providers: [provideZonelessChangeDetection()],
    }).compileComponents();
    await TestBed.inject(ApplicationInitStatus).donePromise;

    const fixture = TestBed.createComponent(ContentGalleryComponent);
    fixture.componentRef.setInput('images', []);
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelectorAll('figure').length).toBe(0);
  });
});
