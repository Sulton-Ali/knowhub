import type { ProseMirrorJson } from '@knowhub/contracts';
import type { I18nLocale } from '@knowhub/i18n';

export type TranslationDraftSnapshot = {
  title: string;
  summary: string;
  slug: string;
  bodyJson: ProseMirrorJson;
};

const STORAGE_PREFIX = 'knowhub:translation-draft:';

function storageKey(contentId: string, locale: I18nLocale): string {
  return `${STORAGE_PREFIX}${contentId}:${locale}`;
}

export function readTranslationDraft(
  storage: Pick<Storage, 'getItem'>,
  contentId: string,
  locale: I18nLocale,
): TranslationDraftSnapshot | null {
  const raw = storage.getItem(storageKey(contentId, locale));
  if (raw === null) {
    return null;
  }
  try {
    const parsed = JSON.parse(raw) as TranslationDraftSnapshot;
    if (typeof parsed.title !== 'string' || typeof parsed.bodyJson !== 'object') {
      return null;
    }
    return {
      title: parsed.title,
      summary: typeof parsed.summary === 'string' ? parsed.summary : '',
      slug: typeof parsed.slug === 'string' ? parsed.slug : '',
      bodyJson: parsed.bodyJson,
    };
  } catch {
    return null;
  }
}

export function writeTranslationDraft(
  storage: Pick<Storage, 'setItem'>,
  contentId: string,
  locale: I18nLocale,
  snapshot: TranslationDraftSnapshot,
): void {
  storage.setItem(storageKey(contentId, locale), JSON.stringify(snapshot));
}

export function emptyBodyJson(): ProseMirrorJson {
  return {
    type: 'doc',
    content: [{ type: 'paragraph' }],
  };
}
