import { describe, expect, it } from 'vitest';

import {
  assertExtensionsMatchAllowList,
  buildKnowhubTiptapExtensions,
  listRegisteredSchemaNames,
} from './allow-list-parity';
import { emptyBodyJson } from './translation-draft-cache';

describe('Knowhub TipTap allow-list parity', () => {
  it('registers only ADR-005 node and mark types', () => {
    const extensions = buildKnowhubTiptapExtensions();
    expect(() => assertExtensionsMatchAllowList(extensions)).not.toThrow();
    const { nodes, marks } = listRegisteredSchemaNames(extensions);
    expect(nodes).toContain('image');
    expect(nodes).not.toContain('table');
    expect(marks).toContain('link');
    expect(marks).not.toContain('highlight');
  });

  it('uses an empty doc compatible with paragraph-only content', () => {
    const doc = emptyBodyJson();
    expect(doc).toEqual({
      type: 'doc',
      content: [{ type: 'paragraph' }],
    });
  });
});
