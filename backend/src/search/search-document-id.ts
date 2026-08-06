/** Meilisearch primary key: `{entityId}_{locale}` (underscore — ADR-002). */
export function searchDocumentId(entityId: string, locale: string): string {
  return `${entityId}_${locale}`;
}
