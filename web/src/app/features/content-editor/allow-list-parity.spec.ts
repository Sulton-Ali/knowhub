import { describe, expect, it } from 'vitest';

import {
  assertExtensionsMatchAllowList,
  buildKnowhubTiptapExtensions,
  snapshotTiptapSchema,
} from './allow-list-parity';
import { emptyBodyJson } from './translation-draft-cache';

describe('Knowhub TipTap allow-list parity', () => {
  it('registers only ADR-005 node and mark types with allow-listed schema attrs', () => {
    const extensions = buildKnowhubTiptapExtensions();
    expect(() => assertExtensionsMatchAllowList(extensions)).not.toThrow();
    const snapshot = snapshotTiptapSchema(extensions);
    expect(snapshot.nodes).toContain('image');
    expect(snapshot.nodes).not.toContain('table');
    expect(snapshot.marks).toContain('link');
    expect(snapshot.markAttrKeys['link']?.sort()).toEqual([
      'class',
      'href',
      'rel',
      'target',
      'title',
    ]);
    expect(snapshot.nodeAttrKeys['orderedList']?.sort()).toEqual(['start', 'type']);
    expect(snapshot.nodeAttrKeys['image']?.sort()).toEqual([
      'alt',
      'height',
      'src',
      'title',
      'width',
    ]);
    expect(new Set(snapshot.extensionNames).size).toBe(snapshot.extensionNames.length);
  });

  it('uses an empty doc compatible with paragraph-only content', () => {
    const doc = emptyBodyJson();
    expect(doc).toEqual({
      type: 'doc',
      content: [{ type: 'paragraph' }],
    });
  });
});
