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

  // --- C1/C2: prototype-chain property access must never let a magic key through --------
  describe('prototype-named node types and attributes (C1, C2)', () => {
    const MAGIC_KEYS = [
      'constructor',
      '__proto__',
      'toString',
      'hasOwnProperty',
      'valueOf',
      'isPrototypeOf',
      'propertyIsEnumerable',
      'toLocaleString',
    ];

    it.each(MAGIC_KEYS)(
      'rejects a node type of %s with RichTextValidationError, not a TypeError',
      (type) => {
        const doc = { type: 'doc', content: [{ type }] };
        let caught: unknown;
        try {
          validateRichText(doc);
        } catch (error) {
          caught = error;
        }
        expect(caught).toBeInstanceOf(RichTextValidationError);
        expect(caught).not.toBeInstanceOf(TypeError);
      },
    );

    it.each(MAGIC_KEYS)(
      'rejects an attribute named %s on an allowed node, and drops it from nothing (it never validates)',
      (key) => {
        const doc = {
          type: 'doc',
          content: [
            { type: 'paragraph', attrs: { [key]: 'x' }, content: [{ type: 'text', text: 'x' }] },
          ],
        };
        let caught: unknown;
        try {
          validateRichText(doc);
        } catch (error) {
          caught = error;
        }
        expect(caught).toBeInstanceOf(RichTextValidationError);
        expect(caught).not.toBeInstanceOf(TypeError);
      },
    );

    it.each(MAGIC_KEYS)(
      'rejects a mark type of %s with RichTextValidationError, not a TypeError',
      (type) => {
        const doc = {
          type: 'doc',
          content: [
            { type: 'paragraph', content: [{ type: 'text', text: 'x', marks: [{ type }] }] },
          ],
        };
        let caught: unknown;
        try {
          validateRichText(doc);
        } catch (error) {
          caught = error;
        }
        expect(caught).toBeInstanceOf(RichTextValidationError);
        expect(caught).not.toBeInstanceOf(TypeError);
      },
    );

    it('does not crash validating a document where every node type is prototype-named', () => {
      // Reproduces the exact C1 crash: NODE_ALLOW_LIST['constructor'] is a truthy
      // inherited function, so `if (!spec)` used to pass straight through to
      // `validateAttrs(..., spec.attrs, ...)` with `spec.attrs === undefined`.
      const doc = { type: 'doc', content: [{ type: 'constructor' }] };
      expect(() => validateRichText(doc)).toThrow(RichTextValidationError);
    });
  });

  // --- M3: content model — a node may only contain what its allow-list entry permits ----
  describe('content model (M3)', () => {
    it('rejects a doc nested inside a doc', () => {
      const doc = {
        type: 'doc',
        content: [{ type: 'doc', content: [{ type: 'paragraph', content: [] }] }],
      };
      expect(() => validateRichText(doc)).toThrow(RichTextValidationError);
    });

    it('rejects content on a leaf node (hardBreak)', () => {
      const doc = {
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [{ type: 'hardBreak', content: [{ type: 'text', text: 'hidden' }] }],
          },
        ],
      };
      expect(() => validateRichText(doc)).toThrow(RichTextValidationError);
    });

    it('rejects content on a leaf node (image)', () => {
      const doc = {
        type: 'doc',
        content: [
          {
            type: 'image',
            attrs: { src: 'https://cdn.knowhub.app/x.png' },
            content: [{ type: 'text', text: 'hidden' }],
          },
        ],
      };
      expect(() => validateRichText(doc)).toThrow(RichTextValidationError);
    });

    it('rejects a block node (paragraph) inside inline content (heading)', () => {
      const doc = {
        type: 'doc',
        content: [
          {
            type: 'heading',
            attrs: { level: 2 },
            content: [{ type: 'paragraph', content: [{ type: 'text', text: 'x' }] }],
          },
        ],
      };
      expect(() => validateRichText(doc)).toThrow(RichTextValidationError);
    });

    it('rejects a paragraph directly inside a bulletList (must go through listItem)', () => {
      const doc = {
        type: 'doc',
        content: [
          {
            type: 'bulletList',
            content: [{ type: 'paragraph', content: [{ type: 'text', text: 'x' }] }],
          },
        ],
      };
      expect(() => validateRichText(doc)).toThrow(RichTextValidationError);
    });
  });

  // --- M4: duplicate mark types are rejected, not silently last-wins -------------------
  it('rejects two marks of the same type on one text node', () => {
    const doc = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            {
              type: 'text',
              text: 'x',
              marks: [
                { type: 'link', attrs: { href: 'https://a.example' } },
                { type: 'link', attrs: { href: 'https://b.example' } },
              ],
            },
          ],
        },
      ],
    };
    expect(() => validateRichText(doc)).toThrow(RichTextValidationError);
  });

  // --- Bounds (minor) --------------------------------------------------------------------
  describe('bounds', () => {
    it('rejects a single text node over the length cap', () => {
      const doc = {
        type: 'doc',
        content: [{ type: 'paragraph', content: [{ type: 'text', text: 'a'.repeat(20_001) }] }],
      };
      expect(() => validateRichText(doc)).toThrow(RichTextValidationError);
    });

    it('accepts a single text node right at the length cap', () => {
      const doc = {
        type: 'doc',
        content: [{ type: 'paragraph', content: [{ type: 'text', text: 'a'.repeat(20_000) }] }],
      };
      expect(() => validateRichText(doc)).not.toThrow();
    });

    it('rejects cumulative text across many nodes over the total cap', () => {
      const content = Array.from({ length: 40 }, () => ({
        type: 'paragraph',
        content: [{ type: 'text', text: 'a'.repeat(20_000) }],
      }));
      const doc = { type: 'doc', content };
      expect(() => validateRichText(doc)).toThrow(RichTextValidationError);
    });

    it('rejects an oversized marks array on one text node', () => {
      const doc = {
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [
              {
                type: 'text',
                text: 'x',
                // Distinct-ish types so this cannot also be caught by the duplicate check —
                // it is the array-length bound that must reject this.
                marks: Array.from({ length: 200_000 }, (_, i) => ({
                  type: i % 2 === 0 ? 'bold' : 'italic',
                })),
              },
            ],
          },
        ],
      };
      const start = Date.now();
      expect(() => validateRichText(doc)).toThrow(RichTextValidationError);
      expect(Date.now() - start).toBeLessThan(1000);
    });
  });
});
