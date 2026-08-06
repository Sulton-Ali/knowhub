import { ApplicationInitStatus, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { ContentPublicCover } from '@knowhub/contracts';
import { describe, expect, it } from 'vitest';

import { ContentCoverPictureComponent } from './content-cover-picture.component';

const cover: ContentPublicCover = {
  blurhash: 'LKO2?U%2Tw=w]~RBVZRi};RPxuwH',
  variants: [
    {
      label: 'sm',
      format: 'jpeg',
      url: 'https://cdn.example/sm.jpeg',
    },
    {
      label: 'sm',
      format: 'webp',
      url: 'https://cdn.example/sm.webp',
    },
    {
      label: 'sm',
      format: 'avif',
      url: 'https://cdn.example/sm.avif',
    },
  ],
};

describe('ContentCoverPictureComponent', () => {
  it('renders avif before webp before jpeg in picture sources', async () => {
    await TestBed.configureTestingModule({
      imports: [ContentCoverPictureComponent],
      providers: [provideZonelessChangeDetection()],
    }).compileComponents();
    await TestBed.inject(ApplicationInitStatus).donePromise;

    const fixture = TestBed.createComponent(ContentCoverPictureComponent);
    fixture.componentRef.setInput('cover', cover);
    fixture.componentRef.setInput('alt', 'Cover');
    fixture.detectChanges();

    const sources = fixture.nativeElement.querySelectorAll('source');
    expect(sources.length).toBe(3);
    expect(sources[0]?.getAttribute('type')).toBe('image/avif');
    expect(sources[1]?.getAttribute('type')).toBe('image/webp');
    expect(sources[2]?.getAttribute('type')).toBe('image/jpeg');
    const img = fixture.nativeElement.querySelector('img');
    expect(img?.getAttribute('src')).toBe('https://cdn.example/sm.jpeg');
  });

  it('resets loaded state when the cover input changes', async () => {
    await TestBed.configureTestingModule({
      imports: [ContentCoverPictureComponent],
      providers: [provideZonelessChangeDetection()],
    }).compileComponents();
    await TestBed.inject(ApplicationInitStatus).donePromise;

    const fixture = TestBed.createComponent(ContentCoverPictureComponent);
    fixture.componentRef.setInput('cover', cover);
    fixture.detectChanges();
    fixture.componentInstance.onImageLoad();
    expect(fixture.componentInstance.imageLoaded()).toBe(true);

    const otherCover: ContentPublicCover = {
      ...cover,
      variants: [{ label: 'md', format: 'jpeg', url: 'https://cdn.example/md.jpeg' }],
    };
    fixture.componentRef.setInput('cover', otherCover);
    fixture.detectChanges();
    expect(fixture.componentInstance.imageLoaded()).toBe(false);
  });
});
