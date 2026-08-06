import { describe, expect, it } from 'vitest';

import { searchDocumentId } from './search-document-id';

describe('searchDocumentId', () => {
  it('uses underscore between entity id and locale', () => {
    const entityId = '550e8400-e29b-41d4-a716-446655440000';
    expect(searchDocumentId(entityId, 'uz')).toBe(`${entityId}_uz`);
    expect(searchDocumentId(entityId, 'uz')).not.toContain(':');
  });
});
