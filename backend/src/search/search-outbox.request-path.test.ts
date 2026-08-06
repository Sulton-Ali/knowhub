import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

const backendSrc = path.join(__dirname, '..');

const requestPathSources = [
  'content/content.service.ts',
  'content/content.repository.ts',
  'library/library.service.ts',
  'library/library.repository.ts',
];

describe('search outbox request paths', () => {
  it('does not reference Meilisearch in content or library write paths', () => {
    for (const relative of requestPathSources) {
      const text = readFileSync(path.join(backendSrc, relative), 'utf8');
      expect(text.toLowerCase()).not.toContain('meilisearch');
      expect(text).not.toMatch(/MEILISEARCH_CLIENT/);
    }
  });
});
