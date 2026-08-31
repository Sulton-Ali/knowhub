import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import type { ContentGalleryItem } from '@knowhub/contracts';
import type { I18nLocale } from '@knowhub/i18n';

import { ContentCoverPictureComponent } from './content-cover-picture.component';
import { resolveGalleryCaption } from './resolve-gallery-caption';

/** Grid of a content item's `content_media` gallery — reuses `ContentCoverPictureComponent`
 * per image (same blurhash/responsive `<picture>` handling `cover` already has). */
@Component({
  selector: 'app-content-gallery',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ContentCoverPictureComponent],
  host: {
    class: 'grid grid-cols-2 gap-3 sm:grid-cols-3',
  },
  template: `
    @for (image of images(); track image.mediaId) {
      <figure class="space-y-1">
        <div class="aspect-square overflow-hidden rounded-control shadow-card">
          <app-content-cover-picture
            [cover]="{ blurhash: image.blurhash, variants: image.variants }"
            [alt]="captionFor(image) ?? ''"
          />
        </div>
        @if (captionFor(image); as caption) {
          <figcaption class="text-xs text-muted">{{ caption }}</figcaption>
        }
      </figure>
    }
  `,
})
export class ContentGalleryComponent {
  readonly images = input.required<ContentGalleryItem[]>();
  readonly locale = input<I18nLocale>('uz');

  captionFor(image: ContentGalleryItem): string | undefined {
    return resolveGalleryCaption(image.caption, this.locale());
  }
}
