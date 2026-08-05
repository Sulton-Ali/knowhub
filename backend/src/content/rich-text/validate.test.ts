import { describe, expect, it } from 'vitest';

import { RichTextValidationError, validateRichText } from './validate';

/** A document exercising every allowed node and mark type, for round-trip coverage. */
function fullAllowedDocument() {
  return {
    type: 'doc',
    content: [
      { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Title' }] },
      {
        type: 'paragraph',
        content: [
          { type: 'text', text: 'plain ' },
          { type: 'text', text: 'bold', marks: [{ type: 'bold' }] },
          { type: 'text', text: ' ' },
          { type: 'text', text: 'italic', marks: [{ type: 'italic' }] },
          { type: 'text', text: ' ' },
          { type: 'text', text: 'underline', marks: [{ type: 'underline' }] },
          { type: 'text', text: ' ' },
          { type: 'text', text: 'strike', marks: [{ type: 'strike' }] },
          { type: 'text', text: ' ' },
          { type: 'text', text: 'code', marks: [{ type: 'code' }] },
          { type: 'text', text: ' ' },
          {
            type: 'text',
            text: 'link',
            marks: [{ type: 'link', attrs: { href: 'https://example.com' } }],
          },
          { type: 'hardBreak' },
        ],
      },
      {
        type: 'bulletList',
        content: [
          {
            type: 'listItem',
            content: [{ type: 'paragraph', content: [{ type: 'text', text: 'a' }] }],
          },
        ],
      },
      {
        type: 'orderedList',
        attrs: { start: 3 },
        content: [
          {
            type: 'listItem',
            content: [{ type: 'paragraph', content: [{ type: 'text', text: 'b' }] }],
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
      { type: 'horizontalRule' },
      {
        type: 'image',
        attrs: { src: 'https://cdn.knowhub.app/x.png', alt: 'a photo', title: null },
      },
    ],
  };
}

describe('validateRichText', () => {
  it('accepts a document using the full allowed node/mark set', () => {
    const doc = validateRichText(fullAllowedDocument());
    expect(doc.type).toBe('doc');
    expect(doc.content).toBeDefined();
  });

  it('rejects a root that is not type "doc"', () => {
    expect(() => validateRichText({ type: 'paragraph', content: [] })).toThrow(
      RichTextValidationError,
    );
  });

  // --- The Phase 2 Done-when assertion --------------------------------------------------
  it('rejects a <script>-equivalent node with INVALID_RICH_TEXT and does NOT sanitise-and-accept', () => {
    const malicious = {
      type: 'doc',
      content: [{ type: 'script', attrs: { src: 'https://evil.example/payload.js' } }],
    };

    let caught: unknown;
    try {
      validateRichText(malicious);
      caught = undefined;
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(RichTextValidationError);
    expect((caught as RichTextValidationError).code).toBe('INVALID_RICH_TEXT');

    // The function must not return anything on rejection — there is no "cleaned document"
    // return value to inspect, which is itself the guarantee: rejection always throws.
    expect(() => validateRichText(malicious)).toThrow(RichTextValidationError);
  });

  it('rejects a raw HTML-ish node type embedded deeper in an otherwise valid document', () => {
    const doc = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'before' },
            { type: 'html', attrs: { value: '<script>alert(1)</script>' } },
          ],
        },
      ],
    };
    expect(() => validateRichText(doc)).toThrow(RichTextValidationError);
  });

  it('rejects a disallowed mark on an otherwise-allowed node', () => {
    const doc = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'x', marks: [{ type: 'highlight', attrs: { color: 'yellow' } }] },
          ],
        },
      ],
    };
    expect(() => validateRichText(doc)).toThrow(RichTextValidationError);
  });

  it('rejects a link mark whose href uses a javascript: scheme', () => {
    const doc = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            {
              type: 'text',
              text: 'click me',
              marks: [{ type: 'link', attrs: { href: 'javascript:alert(document.cookie)' } }],
            },
          ],
        },
      ],
    };
    expect(() => validateRichText(doc)).toThrow(RichTextValidationError);
  });

  it('rejects an allowed node carrying an unexpected attribute (event handler style)', () => {
    const doc = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          attrs: { onclick: 'alert(1)' },
          content: [{ type: 'text', text: 'x' }],
        },
      ],
    };
    expect(() => validateRichText(doc)).toThrow(RichTextValidationError);
  });

  it('rejects an image node carrying an unexpected attribute', () => {
    const doc = {
      type: 'doc',
      content: [
        {
          type: 'image',
          attrs: { src: 'https://cdn.knowhub.app/x.png', onerror: 'alert(1)' },
        },
      ],
    };
    expect(() => validateRichText(doc)).toThrow(RichTextValidationError);
  });

  it('rejects a heading with an out-of-range level', () => {
    const doc = { type: 'doc', content: [{ type: 'heading', attrs: { level: 1 }, content: [] }] };
    expect(() => validateRichText(doc)).toThrow(RichTextValidationError);
  });

  it('rejects marks present on a non-text node', () => {
    const doc = {
      type: 'doc',
      content: [
        { type: 'paragraph', marks: [{ type: 'bold' }], content: [{ type: 'text', text: 'x' }] },
      ],
    };
    expect(() => validateRichText(doc)).toThrow(RichTextValidationError);
  });

  it('rejects an empty text node', () => {
    const doc = {
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: '' }] }],
    };
    expect(() => validateRichText(doc)).toThrow(RichTextValidationError);
  });

  it('rejects non-object input', () => {
    expect(() => validateRichText(null)).toThrow(RichTextValidationError);
    expect(() => validateRichText('<script>alert(1)</script>')).toThrow(RichTextValidationError);
    expect(() => validateRichText([])).toThrow(RichTextValidationError);
  });

  it('does not hang or blow the stack on a very deeply nested document, and rejects it', () => {
    let node: unknown = { type: 'paragraph', content: [{ type: 'text', text: 'leaf' }] };
    for (let i = 0; i < 5000; i += 1) {
      node = { type: 'blockquote', content: [node] };
    }
    const doc = { type: 'doc', content: [node] };

    const start = Date.now();
    expect(() => validateRichText(doc)).toThrow(RichTextValidationError);
    expect(Date.now() - start).toBeLessThan(1000);
  });

  it('does not hang on a very wide document', () => {
    const content = Array.from({ length: 20000 }, (_, i) => ({
      type: 'paragraph',
      content: [{ type: 'text', text: `p${i}` }],
    }));
    const doc = { type: 'doc', content };

    const start = Date.now();
    expect(() => validateRichText(doc)).toThrow(RichTextValidationError);
    expect(Date.now() - start).toBeLessThan(1000);
  });
});
