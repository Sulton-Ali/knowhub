import type { ContentDiffPayload, ContentDiffTranslation } from './content-diff.schema';

export type ScalarFieldDiff = {
  field: string;
  liveValue: string | number | null;
  pendingValue: string | number | null;
  changed: boolean;
};

/**
 * Fields a `content_revisions` snapshot can actually change (mirrors
 * `patchContentRequestSchema`'s editable fields plus the server-derived video fields that
 * follow from `videoUrl`). `id`/`authorId`/`type`/`status`/`originalLocale` are excluded —
 * they never differ between `live` and `pending` for the same content item.
 */
const COMPARABLE_SCALAR_FIELDS = [
  'accessLevel',
  'categoryId',
  'coverMediaId',
  'videoUrl',
  'videoProvider',
  'videoId',
  'videoDurationSeconds',
] as const satisfies readonly (keyof ContentDiffPayload)[];

export type TranslationDiffStatus = 'added' | 'removed' | 'changed' | 'unchanged';

export type TranslationDiff = {
  locale: string;
  status: TranslationDiffStatus;
  live: ContentDiffTranslation | null;
  pending: ContentDiffTranslation | null;
  titleChanged: boolean;
  slugChanged: boolean;
  summaryChanged: boolean;
  bodyHtmlChanged: boolean;
};

export type ContentDiffResult = {
  scalarFields: ScalarFieldDiff[];
  translations: TranslationDiff[];
};

/**
 * Client-side diff between a content item's `live` and `pending` payloads (owner ruling,
 * 2026-08-29 — "review the change, not the whole document" is the UI's job: `GET
 * /moderation/content/{id}/diff` returns both full payloads with NO server-side diff
 * computation, docs/05-API.md § Moderation). Field- and translation-level only — rich-text
 * bodies compare as opaque rendered HTML strings (`bodyHtml`), never word-level, per task
 * scope (no new diffing dependency, `AGENTS.md` hard rule 9).
 */
export function computeContentDiff(
  live: ContentDiffPayload,
  pending: ContentDiffPayload,
): ContentDiffResult {
  const scalarFields = COMPARABLE_SCALAR_FIELDS.map((field): ScalarFieldDiff => {
    const liveValue = live[field];
    const pendingValue = pending[field];
    return { field, liveValue, pendingValue, changed: liveValue !== pendingValue };
  });

  const locales = [
    ...new Set([
      ...live.translations.map((tr) => tr.locale),
      ...pending.translations.map((tr) => tr.locale),
    ]),
  ].sort();

  const translations = locales.map((locale): TranslationDiff => {
    const liveTr = live.translations.find((tr) => tr.locale === locale) ?? null;
    const pendingTr = pending.translations.find((tr) => tr.locale === locale) ?? null;

    if (liveTr === null && pendingTr !== null) {
      return {
        locale,
        status: 'added',
        live: null,
        pending: pendingTr,
        titleChanged: false,
        slugChanged: false,
        summaryChanged: false,
        bodyHtmlChanged: false,
      };
    }

    if (liveTr !== null && pendingTr === null) {
      return {
        locale,
        status: 'removed',
        live: liveTr,
        pending: null,
        titleChanged: false,
        slugChanged: false,
        summaryChanged: false,
        bodyHtmlChanged: false,
      };
    }

    // Both present — `locales` is built from the union of live/pending locales, so this
    // branch is the only remaining case once `added`/`removed` are ruled out.
    if (liveTr !== null && pendingTr !== null) {
      const titleChanged = liveTr.title !== pendingTr.title;
      const slugChanged = liveTr.slug !== pendingTr.slug;
      const summaryChanged = liveTr.summary !== pendingTr.summary;
      const bodyHtmlChanged = liveTr.bodyHtml !== pendingTr.bodyHtml;
      const changed = titleChanged || slugChanged || summaryChanged || bodyHtmlChanged;
      return {
        locale,
        status: changed ? 'changed' : 'unchanged',
        live: liveTr,
        pending: pendingTr,
        titleChanged,
        slugChanged,
        summaryChanged,
        bodyHtmlChanged,
      };
    }

    // Unreachable: `locale` came from the union of both translation lists.
    throw new Error(`content diff: locale "${locale}" missing from both live and pending`);
  });

  return { scalarFields, translations };
}
