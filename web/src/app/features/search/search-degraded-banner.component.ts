import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';

@Component({
  selector: 'app-search-degraded-banner',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe],
  template: `
    @if (degraded()) {
      <p
        class="mb-6 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950"
        role="status"
      >
        {{ 'search.degradedBanner' | transloco }}
      </p>
    }
  `,
})
export class SearchDegradedBannerComponent {
  readonly degraded = input(false);
}
