import { Injectable } from '@angular/core';
import type { Translation } from '@jsverse/transloco';
import { TranslocoLoader } from '@jsverse/transloco';
import { translations, type I18nLocale } from '@knowhub/i18n';

@Injectable({ providedIn: 'root' })
export class KnowhubTranslocoLoader implements TranslocoLoader {
  getTranslation(lang: string): Promise<Translation> {
    return Promise.resolve(translations[lang as I18nLocale] as Translation);
  }
}
