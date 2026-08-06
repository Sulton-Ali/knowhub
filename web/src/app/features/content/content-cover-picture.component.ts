import { isPlatformBrowser } from '@angular/common';
import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  ElementRef,
  inject,
  input,
  PLATFORM_ID,
  signal,
  viewChild,
} from '@angular/core';
import { decode } from 'blurhash';
import type { ContentPublicCover } from '@knowhub/contracts';

import { buildContentCoverPictureModel } from './build-content-cover-picture-model';

const BLURHASH_RENDER_WIDTH = 32;
const BLURHASH_RENDER_HEIGHT = 32;

@Component({
  selector: 'app-content-cover-picture',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'relative block overflow-hidden rounded-xl bg-slate-200',
  },
  template: `
    @if (blurCanvasVisible()) {
      <canvas
        #blurCanvas
        class="absolute inset-0 h-full w-full scale-110 object-cover blur-lg"
        [attr.width]="blurWidth"
        [attr.height]="blurHeight"
        aria-hidden="true"
      ></canvas>
    }
    @if (pictureModel(); as model) {
      <picture class="relative block h-full w-full">
        @for (source of model.sources; track source.srcset + source.type + (source.media ?? '')) {
          @if (source.media) {
            <source [media]="source.media" [type]="source.type" [srcset]="source.srcset" />
          } @else {
            <source [type]="source.type" [srcset]="source.srcset" />
          }
        }
        <img
          class="relative block h-full w-full object-cover transition-opacity duration-300"
          [class.opacity-0]="!imageLoaded()"
          [class.opacity-100]="imageLoaded()"
          [src]="model.imgSrc"
          [alt]="alt()"
          loading="lazy"
          decoding="async"
          (load)="onImageLoad()"
        />
      </picture>
    }
  `,
})
export class ContentCoverPictureComponent {
  readonly cover = input.required<ContentPublicCover>();
  readonly alt = input<string>('');

  private readonly platformId = inject(PLATFORM_ID);
  private readonly blurCanvasRef = viewChild<ElementRef<HTMLCanvasElement>>('blurCanvas');

  readonly blurWidth = BLURHASH_RENDER_WIDTH;
  readonly blurHeight = BLURHASH_RENDER_HEIGHT;

  readonly pictureModel = computed(() => buildContentCoverPictureModel(this.cover().variants));

  readonly imageLoaded = signal(false);
  readonly blurCanvasVisible = computed(
    () => this.cover().blurhash !== null && !this.imageLoaded(),
  );

  constructor() {
    effect(() => {
      this.cover();
      this.imageLoaded.set(false);
    });

    afterNextRender(() => {
      effect(() => {
        if (!isPlatformBrowser(this.platformId)) {
          return;
        }
        const hash = this.cover().blurhash;
        const visible = this.blurCanvasVisible();
        if (!visible || hash === null) {
          return;
        }
        const canvas = this.blurCanvasRef()?.nativeElement;
        if (canvas === undefined) {
          return;
        }
        this.paintBlurhash(canvas, hash);
      });
    });
  }

  onImageLoad(): void {
    this.imageLoaded.set(true);
  }

  private paintBlurhash(canvas: HTMLCanvasElement, hash: string): void {
    try {
      const pixels = decode(hash, BLURHASH_RENDER_WIDTH, BLURHASH_RENDER_HEIGHT);
      const context = canvas.getContext('2d');
      if (context === null) {
        return;
      }
      const imageData = context.createImageData(BLURHASH_RENDER_WIDTH, BLURHASH_RENDER_HEIGHT);
      imageData.data.set(pixels);
      context.putImageData(imageData, 0, 0);
    } catch {
      // Invalid blurhash — leave the slate background.
    }
  }
}
