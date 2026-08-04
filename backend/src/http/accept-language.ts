import { LOCALE_CODES, type LocaleCode } from '@knowhub/contracts';

export const DEFAULT_REQUEST_LOCALE: LocaleCode = 'uz';

const SUPPORTED = new Set<string>(LOCALE_CODES);

function primaryLanguageTag(tag: string): string {
  return tag.trim().toLowerCase().split('-')[0] ?? '';
}

/**
 * Resolves `Accept-Language` to uz | ru | en (docs/05-API.md, docs/03-ARCHITECTURE.md § i18n).
 */
export function resolveRequestLocale(acceptLanguageHeader: string | undefined): LocaleCode {
  if (!acceptLanguageHeader?.trim()) {
    return DEFAULT_REQUEST_LOCALE;
  }

  const candidates: { tag: string; q: number }[] = [];

  for (const part of acceptLanguageHeader.split(',')) {
    const trimmed = part.trim();
    if (!trimmed) {
      continue;
    }
    const [rawTag, ...params] = trimmed.split(';');
    const tag = rawTag?.trim() ?? '';
    if (!tag) {
      continue;
    }
    let q = 1;
    for (const param of params) {
      const match = /^q=(\d+(?:\.\d+)?)$/i.exec(param.trim());
      if (match) {
        q = Number.parseFloat(match[1] ?? '1');
      }
    }
    if (q > 0) {
      candidates.push({ tag, q });
    }
  }

  candidates.sort((a, b) => b.q - a.q);

  for (const { tag } of candidates) {
    const primary = primaryLanguageTag(tag);
    if (SUPPORTED.has(primary)) {
      return primary as LocaleCode;
    }
  }

  return DEFAULT_REQUEST_LOCALE;
}
