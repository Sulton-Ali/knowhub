import { localeCodeSchema, type LocaleCode } from '@knowhub/contracts';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Meilisearch primary key: `{entityId}_{locale}` (underscore — ADR-002). */
export function searchDocumentId(entityId: string, locale: string): string {
  return `${entityId}_${locale}`;
}

/** Alias used by the query/hydration path. */
export function buildSearchDocumentId(entityId: string, locale: LocaleCode): string {
  return searchDocumentId(entityId, locale);
}

/**
 * Meilisearch primary keys are `{entityId}_{locale}` (docs/03-ARCHITECTURE.md § Index layout).
 */
export function parseSearchDocumentId(
  documentId: string,
): { entityId: string; locale: LocaleCode } | undefined {
  const trimmed = documentId.trim();
  const lastUnderscore = trimmed.lastIndexOf('_');
  if (lastUnderscore <= 0 || lastUnderscore >= trimmed.length - 1) {
    return undefined;
  }

  const entityId = trimmed.slice(0, lastUnderscore);
  const localeRaw = trimmed.slice(lastUnderscore + 1);
  if (!UUID_RE.test(entityId)) {
    return undefined;
  }

  const localeParsed = localeCodeSchema.safeParse(localeRaw);
  if (!localeParsed.success) {
    return undefined;
  }

  return { entityId, locale: localeParsed.data };
}
