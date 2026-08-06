import { Pipe, PipeTransform, inject } from '@angular/core';
import { TranslocoService } from '@jsverse/transloco';
import { type I18nLocale } from '@knowhub/i18n';

/** Router `queryParams` for strategy A (`?lang=`). Impure so links follow the active locale. */
@Pipe({
  name: 'langQueryParams',
  pure: false,
})
export class LangQueryParamsPipe implements PipeTransform {
  private readonly transloco = inject(TranslocoService);

  transform(_query?: unknown): { lang: I18nLocale } {
    void _query;
    return { lang: this.transloco.getActiveLang() as I18nLocale };
  }
}
