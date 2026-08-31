import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';

@Component({
  selector: 'app-translation-fallback-banner',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe],
  template: `
    @if (translationFallback()) {
      <p
        class="mb-6 rounded-card border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950"
        role="status"
      >
        {{ 'content.translationFallback' | transloco }}
      </p>
    }
  `,
})
export class TranslationFallbackBannerComponent {
  readonly translationFallback = input(false);
}
