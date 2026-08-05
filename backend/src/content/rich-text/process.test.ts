import { describe, expect, it } from 'vitest';

import { RichTextValidationError } from './validate';
import { processRichText } from './process';

/** True if `needle`'s characters appear in `haystack` in order (not necessarily
 * contiguous) — the property M3 requires between `body_text` and `body_html`: nothing in
 * the extracted plain text should be able to appear that is not also somewhere in the
 * rendered HTML, in the same relative order. */
function isSubsequence(needle: string, haystack: string): boolean {
  let i = 0;
  for (const char of haystack) {
    if (i >= needle.length) {
      break;
    }
    if (char === needle[i]) {
      i += 1;
    }
  }
  return i === needle.length;
}

describe('processRichText', () => {
  it('returns bodyJson, bodyHtml and bodyText built from the same validated tree', () => {
    const result = processRichText({
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: 'hello world' }] }],
    });

    expect(result.bodyJson.type).toBe('doc');
    expect(result.bodyHtml).toBe('<p>hello world</p>');
    expect(result.bodyText).toBe('hello world');
  });

  it('throws RichTextValidationError for disallowed input and returns nothing', () => {
    expect(() => processRichText({ type: 'doc', content: [{ type: 'script' }] })).toThrow(
      RichTextValidationError,
    );
  });

  // --- M3: the property test that would have caught "doc > doc > paragraph" -------------
  it('bodyText is always a subsequence of bodyHtml, for any accepted document', () => {
    const documents: unknown[] = [
      { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'hello' }] }] },
      {
        type: 'doc',
        content: [
          { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Title' }] },
          {
            type: 'paragraph',
            content: [
              { type: 'text', text: 'bold', marks: [{ type: 'bold' }] },
              { type: 'hardBreak' },
              { type: 'text', text: 'plain' },
            ],
          },
          {
            type: 'bulletList',
            content: [
              {
                type: 'listItem',
                content: [{ type: 'paragraph', content: [{ type: 'text', text: 'item one' }] }],
              },
            ],
          },
          {
            type: 'blockquote',
            content: [{ type: 'paragraph', content: [{ type: 'text', text: 'quoted' }] }],
          },
          {
            type: 'codeBlock',
            attrs: { language: 'ts' },
            content: [{ type: 'text', text: 'const x = 1;' }],
          },
          { type: 'image', attrs: { src: 'https://cdn.knowhub.app/x.png' } },
        ],
      },
      { type: 'doc', content: [{ type: 'horizontalRule' }] },
      { type: 'doc', content: [] },
    ];

    for (const input of documents) {
      const { bodyHtml, bodyText } = processRichText(input);
      // Compare on the raw (unescaped) text characters, since HTML-escaping expands some
      // characters (`&`, `<`) without removing information — the subsequence property
      // still holds because escaping only ever inserts characters, never substitutes them
      // out of order.
      expect(isSubsequence(bodyText.replace(/\n/g, ''), bodyHtml)).toBe(true);
    }
  });
});
