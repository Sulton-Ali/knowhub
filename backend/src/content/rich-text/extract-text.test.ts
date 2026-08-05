import { describe, expect, it } from 'vitest';

import { extractPlainText } from './extract-text';
import { validateRichText } from './validate';

describe('extractPlainText', () => {
  it('concatenates text across inline marks without adding markup', () => {
    const doc = validateRichText({
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'Hello ' },
            { type: 'text', text: 'world', marks: [{ type: 'bold' }] },
            { type: 'text', text: '!' },
          ],
        },
      ],
    });

    expect(extractPlainText(doc)).toBe('Hello world!');
  });

  it('separates block-level content with newlines so words do not run together', () => {
    const doc = validateRichText({
      type: 'doc',
      content: [
        { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Title' }] },
        { type: 'paragraph', content: [{ type: 'text', text: 'First paragraph.' }] },
        { type: 'paragraph', content: [{ type: 'text', text: 'Second paragraph.' }] },
      ],
    });

    expect(extractPlainText(doc)).toBe('Title\nFirst paragraph.\nSecond paragraph.');
  });

  it('includes literal script-like text content as plain text, not HTML', () => {
    const doc = validateRichText({
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: '<script>alert(1)</script>' }] },
      ],
    });

    expect(extractPlainText(doc)).toBe('<script>alert(1)</script>');
  });

  it('returns an empty string for a document with no text', () => {
    const doc = validateRichText({ type: 'doc', content: [{ type: 'horizontalRule' }] });
    expect(extractPlainText(doc)).toBe('');
  });

  it('extracts text from list items and blockquotes', () => {
    const doc = validateRichText({
      type: 'doc',
      content: [
        {
          type: 'bulletList',
          content: [
            {
              type: 'listItem',
              content: [{ type: 'paragraph', content: [{ type: 'text', text: 'one' }] }],
            },
            {
              type: 'listItem',
              content: [{ type: 'paragraph', content: [{ type: 'text', text: 'two' }] }],
            },
          ],
        },
        {
          type: 'blockquote',
          content: [{ type: 'paragraph', content: [{ type: 'text', text: 'quoted' }] }],
        },
      ],
    });

    expect(extractPlainText(doc)).toBe('one\ntwo\nquoted');
  });
});
