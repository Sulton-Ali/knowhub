import type { AccessLevel, LocaleCode } from '@knowhub/contracts';

/**
 * Working-copy shape for a `content_revisions.snapshot` row created by editing already-
 * PUBLISHED content (`ContentService#patchContent`/`upsertTranslation`/`deleteTranslation`
 * — `03-ARCHITECTURE.md` § 2: "published --> in_review: teacher edits published item").
 *
 * Deliberately narrower than the full-row snapshot `ContentRepository#submitForReview`
 * stores for a FIRST submission (`04-DATA-MODEL.md` § 4's "full item + translations at
 * submit time" is that flow's convention — a historical record, never read back). THIS
 * snapshot IS read back: merged across successive edits before a decision
 * (`ContentRepository#findPendingRevision`/`upsertPendingRevisionSnapshot`) and applied to
 * the live tables on approve (`ContentRepository#applyRevisionSnapshot`). So it carries
 * only the fields an author can actually edit and a moderator's approve can actually swap
 * in — no `id`/`authorId`/`viewCount`/timestamps, none of which are part of "the edit".
 */
export type ContentRevisionSnapshotItem = {
  categoryId: string;
  coverMediaId: string | null;
  videoProvider: 'youtube' | 'vimeo' | 'self_hosted' | null;
  videoUrl: string | null;
  videoId: string | null;
  accessLevel: AccessLevel;
  readingTimeMinutes: number | null;
};

export type ContentRevisionSnapshotTranslation = {
  locale: LocaleCode;
  title: string;
  slug: string;
  summary: string | null;
  bodyJson: unknown;
  bodyHtml: string | null;
  bodyText: string | null;
};

export type ContentRevisionSnapshot = {
  item: ContentRevisionSnapshotItem;
  translations: ContentRevisionSnapshotTranslation[];
};

/**
 * Structural narrow of a `content_revisions.snapshot` jsonb value into the shape above.
 * The column is `jsonb NOT NULL`, written only by this module's own code (never
 * client-supplied — ADR-005's HTML/JSON input rule governs client input, not a value the
 * server itself produced and is reading back), so this checks shape, not content, and
 * throws loudly on anything else rather than silently guessing.
 */
export function parseContentRevisionSnapshot(value: unknown): ContentRevisionSnapshot {
  if (typeof value !== 'object' || value === null) {
    throw new Error('content_revisions.snapshot is not an object');
  }
  const record = value as Record<string, unknown>;
  const item = record['item'];
  const translations = record['translations'];
  if (typeof item !== 'object' || item === null || !Array.isArray(translations)) {
    throw new Error('content_revisions.snapshot has an unexpected shape');
  }
  return {
    item: item as ContentRevisionSnapshotItem,
    translations: translations as ContentRevisionSnapshotTranslation[],
  };
}
