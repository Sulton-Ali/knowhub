import type { ContentAuthoringDetailResponse, ProseMirrorJson } from '@knowhub/contracts';
import type { I18nLocale } from '@knowhub/i18n';

import { emptyBodyJson, type TranslationDraftSnapshot } from './translation-draft-cache';

export type LocaleEditorState = {
  title: string;
  slug: string;
  summary: string;
  bodyJson: ProseMirrorJson;
  /** False until authoring detail GET succeeded — blocks autosave to prevent data loss. */
  canPersist: boolean;
};

export function resolveLocaleEditorState(input: {
  detail: ContentAuthoringDetailResponse | null;
  locale: I18nLocale;
  sessionCache: TranslationDraftSnapshot | null;
}): LocaleEditorState {
  if (input.detail === null) {
    return {
      title: '',
      slug: '',
      summary: '',
      bodyJson: emptyBodyJson(),
      canPersist: false,
    };
  }

  if (input.sessionCache !== null) {
    return {
      title: input.sessionCache.title,
      slug: input.sessionCache.slug,
      summary: input.sessionCache.summary,
      bodyJson: input.sessionCache.bodyJson,
      canPersist: true,
    };
  }

  const row = input.detail.translations.find((tr) => tr.locale === input.locale);
  if (row !== undefined) {
    return {
      title: row.title,
      slug: row.slug,
      summary: row.summary ?? '',
      bodyJson: row.bodyJson,
      canPersist: true,
    };
  }

  return {
    title: '',
    slug: '',
    summary: '',
    bodyJson: emptyBodyJson(),
    canPersist: true,
  };
}
